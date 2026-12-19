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

/** For the log: Resend's answer can name the address of the account. */
const withoutAddresses = (text: string) => text.replace(/[^\s<>()"'`]+@[^\s<>()"'`]+/gu, "[address]");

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

  // Line breaks in a subject (e.g. from a public form's name field) never reach the provider.
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const subject = email.subject.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim();

  const reason = notConnected(env);
  if (reason) {
    if (isDevelopment(env)) console.info(`[email:${email.template}] to=${email.to} subject="${subject}"\n${email.text}`);
    else console.info(`[email:${email.template}] not sent: ${reason}`);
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
      }
    } catch (cause) {
      status = "failed";
      error = (cause instanceof Error && cause.message.slice(0, 500)) || "Network error";
    }
  }

  await db.run(
    `INSERT INTO email_log (id, to_address, subject, template, status, provider_id, error, related_type, related_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, email.to, subject, email.template, status, providerId, error, email.related?.type ?? null, email.related?.id ?? null],
  );
  if (error) console.error(`[email:${email.template}] not sent: ${withoutAddresses(error)}`);
  return { status, id, ...(error ? { error } : {}) };
}
