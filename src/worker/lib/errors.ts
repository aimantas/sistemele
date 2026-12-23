import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";
import { ERROR_CODE_NOTE, type ApiErrorBody } from "@/shared/api";
import { newId } from "@/shared/ids";
import type { AppEnv } from "../env";

/**
 * Throw AppError from any route, service or tool. The global handler turns it
 * into `{ error: { code, message, issues? } }` with the right status.
 */
export class AppError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly issues?: Record<string, string>,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, issues?: Record<string, string>) => new AppError(400, "bad_request", message, issues);
export const unauthorized = (message = "Sign in to continue.") => new AppError(401, "unauthorized", message);
export const forbidden = (message = "You do not have access to this action.") => new AppError(403, "forbidden", message);
export const notFound = (what = "Record") => new AppError(404, "not_found", `${what} was not found.`);
export const conflict = (message: string) => new AppError(409, "conflict", message);
export const tooManyRequests = (message = "Too many attempts. Wait a few minutes and try again.") => new AppError(429, "rate_limited", message);

export function zodIssues(error: ZodError): Record<string, string> {
  const issues: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.join(".") || "_";
    issues[path] ??= issue.message;
  }
  return issues;
}

export function toErrorBody(error: unknown): { status: ContentfulStatusCode; body: ApiErrorBody } {
  if (error instanceof AppError) {
    return { status: error.status, body: { error: { code: error.code, message: error.message, issues: error.issues } } };
  }
  if (error instanceof ZodError) {
    return { status: 422, body: { error: { code: "validation_failed", message: "Check the highlighted fields.", issues: zodIssues(error) } } };
  }
  if (error instanceof HTTPException) {
    return { status: error.status as ContentfulStatusCode, body: { error: { code: "http_error", message: error.message } } };
  }
  return { status: 500, body: { error: { code: "internal_error", message: "Something went wrong on our side. Try again." } } };
}

/** For the log: an error, or what a provider answered, can name someone's address. It ends at a slash, so file paths in a stack stay whole. */
export const withoutAddresses = (text: string) => text.replace(/[^\s<>()"'`/]{1,64}(?:@|%40)[^\s<>()"'`/]+/gu, "[address]");

/** For the log: V8 quotes up to 20 characters of the text that JSON.parse could not read, which can be what someone typed. */
const withoutQuotedJson = (text: string) => text.replace(/(Unexpected token '[^]', )?(?:\.{3})?"[^]{0,40}?"(?:\.{3})? is not valid JSON/gu, "$1[text] is not valid JSON");

/** For the log: no query string, and no secret from a private link such as /q/:token. Capitals tell what randomToken() makes from ids and slugs. */
const pathForLog = (url: string) => withoutAddresses(new URL(url).pathname.replace(/[\w%-]{32,}/gu, (part) => (/[A-Z]/u.test(part) ? "[token]" : part)));

/** An error as its stack, a plain object as JSON. */
function thrownText(thrown: unknown): string {
  if (thrown instanceof Error && thrown.stack) return thrown.stack;
  try {
    const text = String(thrown);
    return text === "[object Object]" ? JSON.stringify(thrown) : text;
  } catch {
    return "[object Object]";
  }
}

/** With its causes, at most five: they can go in a circle. */
function withCauses(error: unknown, limit = 5): string {
  const cause = error instanceof Error && limit > 0 ? error.cause : undefined;
  return thrownText(error) + (cause ? `\nCaused by: ${withCauses(cause, limit - 1)}` : "");
}

/** Writes an error to the Worker log after `label`. Use it instead of console.error, which would print the email addresses and the typed text an error can hold. */
export function logError(label: string, error: unknown): void {
  console.error(`${label} ${withoutAddresses(withoutQuotedJson(withCauses(error)))}`);
}

/**
 * The answer to a failed request or MCP tool (`tool` is its name). An error
 * nobody planned gets a short code: in the body, in the sentence people read,
 * and in the one entry it writes to the Worker log, so a report can be found.
 */
export function reportError(error: unknown, c: Context<AppEnv>, tool?: string): { status: ContentfulStatusCode; body: ApiErrorBody } {
  const { status, body } = toErrorBody(error);
  if (status < 500) return { status, body };
  const id = newId("err").slice(-8);
  const user = c.get("user");
  logError(["[sistemele] unhandled error", id, c.req.method, pathForLog(c.req.url), tool, user && `user=${user.id}`].filter(Boolean).join(" "), error);
  return { status, body: { error: { ...body.error, id, message: `${body.error.message} ${ERROR_CODE_NOTE} ${id}` } } };
}

export function handleError(error: unknown, c: Context<AppEnv>): Response {
  const { status, body } = reportError(error, c);
  return c.json(body, status);
}
