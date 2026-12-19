import type { EmailOutcome } from "@/shared/api";
import { newId } from "@/shared/ids";
import { isDemo, isDevelopment, type Env } from "../env";
import type { Db } from "../lib/db";
import { AppError } from "../lib/errors";
import type { RenderedEmail } from "./layout";

export interface OutgoingEmail extends RenderedEmail {
  to: string;
  subject: string;
  /** Template id for the email log, e.g. "auth.magic_link" or "invoices.issued". */
  template: string;
  replyTo?: string;
  related?: { type: string; id: string };
}

export type EmailStatus = EmailOutcome["status"];

export interface EmailResult extends EmailOutcome {
  /** The email_log row; empty when the email was stopped before it got there. */
  id: string;
}

/** The reason given when the hourly cap in ctx.sendEmail stops a person's email. */
export const EMAIL_CAP_REASON = "You have sent a lot of email in the last hour.";

/** True when email can really be sent. A demo never sends email, even with a key. */
export function emailConfigured(env: Pick<Env, "RESEND_API_KEY" | "DEMO_MODE" | "APP_ENV">): boolean {
  return Boolean(env.RESEND_API_KEY) && !isDemo(env);
}

/**
 * Sends through Resend (https://resend.com/docs/api-reference/emails/send-email).
 * Without RESEND_API_KEY the email is not sent and is logged as "logged", so
 * local development and tests never send real mail. Only in development is
 * the body (which can hold sign-in and document links) printed to the console;
 * a deployed Worker's logs never contain it.
 * Every attempt is written to email_log. Callers decide whether a failure
 * is fatal; this function never throws, not even when that log cannot be
 * written, because by then the email may be out.
 */
export async function sendEmail(env: Env, db: Db, email: OutgoingEmail): Promise<EmailResult> {
  const id = newId("eml");
  let status: EmailStatus = "logged";
  let reason: string | undefined;
  let providerId: string | null = null;
  let error: string | null = null;

  // Line breaks in a subject (e.g. from a public form's name field) never reach the provider.
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const subject = email.subject.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim();

  if (!emailConfigured(env)) {
    reason = isDemo(env) ? "This demo never sends email." : "Email delivery is not set up.";
    if (isDevelopment(env)) console.info(`[email:${email.template}] to=${email.to} subject="${subject}"\n${email.text}`);
    else console.info(`[email:${email.template}] not sent: RESEND_API_KEY is not set`);
  } else {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: env.EMAIL_FROM,
          to: [email.to],
          subject,
          html: email.html,
          text: email.text,
          reply_to: email.replyTo,
          tags: [{ name: "template", value: email.template.replace(/[^a-zA-Z0-9_-]/gu, "_") }],
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
      if (response.ok) {
        status = "sent";
        providerId = body.id ?? null;
      } else {
        status = "failed";
        error = `${response.status} ${body.message ?? "Resend rejected the email"}`.slice(0, 500);
        reason = `The email service refused it (${error}).`;
      }
    } catch (cause) {
      status = "failed";
      error = cause instanceof Error ? cause.message.slice(0, 500) : "Network error";
      reason = "The email service could not be reached.";
    }
  }

  await db
    .run(
      `INSERT INTO email_log (id, to_address, subject, template, status, provider_id, error, related_type, related_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, email.to, subject, email.template, status, providerId, error, email.related?.type ?? null, email.related?.id ?? null],
    )
    .catch((cause: unknown) => console.error(`[email:${email.template}] ${status}, but not written to the email log`, cause));
  if (status === "failed") console.error(`[email:${email.template}] failed: ${error}`);
  return { status, id, reason };
}

/**
 * For an email that follows a saved change: `ctx.sendEmail(email).catch(emailFailure)`.
 * The change stands whatever happens to the email, so the caller reports the
 * failure in its result instead of throwing.
 */
export function emailFailure(error: unknown): EmailResult {
  const capped = error instanceof AppError && error.code === "rate_limited";
  if (!capped) console.error("[email] not sent", error);
  return { status: "failed", id: "", reason: capped ? EMAIL_CAP_REASON : "Something went wrong while sending it." };
}
