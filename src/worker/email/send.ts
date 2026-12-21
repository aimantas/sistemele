import { EMAIL_STATES, type EmailSetup, type EmailState } from "@/shared/email";
import { newId } from "@/shared/ids";
import { isDemo, isDevelopment, type Env } from "../env";
import type { Db } from "../lib/db";
import type { RenderedEmail } from "./layout";

export interface OutgoingEmail extends RenderedEmail {
  to: string;
  subject: string;
  /** Template id for the email log, e.g. "auth.magic_link" or "invoices.issued". */
  template: string;
  replyTo?: string;
  related?: { type: string; id: string };
}

export type EmailStatus = "sent" | "logged" | "failed";

export interface EmailResult {
  status: EmailStatus;
  id: string;
  /** The provider's answer when the status is "failed", e.g. "403 The example.com domain is not verified." */
  error?: string;
}

type EmailEnv = Pick<Env, "RESEND_API_KEY" | "EMAIL_FROM" | "DEMO_MODE" | "APP_ENV">;

/** Why no email can go out at all, or null. A demo never sends email, even with a key. */
function notConnected(env: EmailEnv): string | null {
  if (isDemo(env)) return "the demo sends no email";
  if (!env.RESEND_API_KEY?.trim()) return "RESEND_API_KEY is not set";
  if (!env.EMAIL_FROM?.trim()) return "EMAIL_FROM is not set";
  return null;
}

export function emailState(env: EmailEnv): EmailState {
  if (notConnected(env)) return "not_connected";
  return /@resend\.dev>?\s*$/iu.test(env.EMAIL_FROM) ? "test_sender" : "ready";
}

export function emailSetup(env: EmailEnv): EmailSetup {
  const state = emailState(env);
  return { state, text: isDemo(env) ? "The demo sends no email." : EMAIL_STATES[state].text, from: env.EMAIL_FROM ?? "" };
}

/** Resend answers 403 to a request without one, and Workers add none (https://resend.com/docs/knowledge-base/403-error-1010). */
const USER_AGENT = "sistemele";

/** What Resend said, for the email log. An answer that is not its JSON (a proxy's error page) is kept only as the status. */
async function refusal(response: Response): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as { message?: string };
  return `${response.status} ${body.message ?? "Resend rejected the email"}`.slice(0, 500);
}

/** For the log: Resend's answer can name the address of the account. */
const withoutAddresses = (text: string) => text.replace(/[^\s<>()"'`]+@[^\s<>()"'`]+/gu, "[address]");

async function record(db: Db, row: { id: string; email: OutgoingEmail; subject: string; status: EmailStatus; providerId: string | null; error: string | null }): Promise<void> {
  const { id, email, subject, status, providerId, error } = row;
  await db.run(
    `INSERT INTO email_log (id, to_address, subject, template, status, provider_id, error, related_type, related_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, email.to, subject, email.template, status, providerId, error, email.related?.type ?? null, email.related?.id ?? null],
  );
}

/** For an email that is held back before it reaches Resend: the email log says so, like for any other attempt. */
export async function recordUnsent(db: Db, email: OutgoingEmail, error: string): Promise<EmailResult> {
  const id = newId("eml");
  await record(db, { id, email, subject: cleanSubject(email.subject), status: "failed", providerId: null, error });
  console.warn(`[email:${email.template}] not sent: ${error}`);
  return { status: "failed", id, error };
}

// Line breaks in a subject (e.g. from a public form's name field) never reach the provider.
// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const cleanSubject = (subject: string) => subject.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim();

/**
 * Sends through Resend (https://resend.com/docs/api-reference/emails/send-email).
 * Without RESEND_API_KEY the email is not sent and is logged as "logged", so
 * local development and tests never send real mail. Only in development is
 * the body (which can hold sign-in and document links) printed to the console;
 * a deployed Worker's logs never contain it, nor an address.
 * Every attempt is written to email_log. Callers decide whether a failure
 * is fatal; this function never throws for provider errors.
 */
export async function sendEmail(env: Env, db: Db, email: OutgoingEmail): Promise<EmailResult> {
  const id = newId("eml");
  let status: EmailStatus = "logged";
  let providerId: string | null = null;
  let error: string | null = null;

  const subject = cleanSubject(email.subject);
  const reason = notConnected(env);
  if (reason) {
    if (isDevelopment(env)) console.info(`[email:${email.template}] to=${email.to} subject="${subject}"\n${email.text}`);
    else console.info(`[email:${email.template}] not sent: ${reason}`);
  } else {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", "User-Agent": USER_AGENT },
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
      if (response.ok) {
        status = "sent";
        providerId = ((await response.json().catch(() => ({}))) as { id?: string }).id ?? null;
      } else {
        status = "failed";
        error = await refusal(response);
      }
    } catch (cause) {
      status = "failed";
      error = (cause instanceof Error && cause.message.slice(0, 500)) || "Network error";
    }
  }

  await record(db, { id, email, subject, status, providerId, error });
  if (error) console.error(`[email:${email.template}] not sent: ${withoutAddresses(error)}`);
  return { status, id, ...(error ? { error } : {}) };
}
