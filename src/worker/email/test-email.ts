import { EMAIL_STATES, type TestEmailResult } from "@/shared/email";
import type { ModuleContext } from "@/modules/types.server";
import { requireEveryModule } from "../auth/token-scope";
import { appOrigin, isDevelopment, type Env } from "../env";
import type { Db } from "../lib/db";
import { enforceRateLimit } from "../lib/rate-limit";
import { renderEmail } from "./layout";
import { emailSetup, type EmailResult } from "./send";

/** Sends the signed-in person a real email and says in plain words what the provider answered. */
export async function sendTestEmail(ctx: ModuleContext): Promise<TestEmailResult> {
  const user = ctx.requireRole("admin");
  requireEveryModule(user);
  await enforceRateLimit(ctx.db, `email:test:${user.id}`, 5, 600);

  const { state, text } = emailSetup(ctx.env);
  const onlyYou = `Nobody else gets email yet. ${text}`;
  const content = renderEmail({
    preheader: `Email from ${ctx.env.APP_NAME} reaches you.`,
    heading: "This is a test email",
    paragraphs: [`You asked for it. Every other email from ${ctx.env.APP_NAME} goes out the same way.`, ...(state === "test_sender" ? [onlyYou] : [])],
    footer: `${ctx.env.APP_NAME} · ${appOrigin(ctx.env)}`,
  });
  const { status, id, error } = await ctx.sendEmail({ to: user.email, subject: `Test email from ${ctx.env.APP_NAME}`, template: "core.test_email", ...content });
  await ctx.audit({ action: "email.tested", entityType: "email", entityId: id, summary: `Test email to ${user.email}: ${status === "sent" ? "sent" : "not sent"}` });

  if (status === "sent") return { status, message: `Resend accepted the email for ${user.email}. ${state === "test_sender" ? onlyYou : "If it is not in your inbox, look in spam."}` };
  if (status === "logged") return { status, message: isDevelopment(ctx.env) ? `${text} This one was printed in the terminal.` : text };
  return { status, message: explainFailure(error ?? ""), detail: error };
}

interface Refusal {
  answer: RegExp;
  meaning: string;
  /** It is about the key or the sender, so it stops every email and not just this one. */
  setup?: boolean;
}

/** What Resend's refusals mean and what to do about them, most specific first. Its own words are shown next to ours. */
const REFUSALS: Refusal[] = [
  { answer: /testing emails/iu, meaning: EMAIL_STATES.test_sender.text, setup: true },
  { answer: /not verified/iu, meaning: "Resend has not verified the domain of EMAIL_FROM. Finish that at resend.com/domains, or use an address on a verified domain.", setup: true },
  { answer: /^401|api key/iu, meaning: "Resend does not accept the API key. Create a new one at resend.com/api-keys and set RESEND_API_KEY again.", setup: true },
  { answer: /invalid `?from/iu, meaning: "EMAIL_FROM is not a valid sender. Write it as Name <name@yourdomain.com>.", setup: true },
  { answer: /hourly limit/iu, meaning: "The hourly limit for email was reached. Try again later." },
  { answer: /quota/iu, meaning: "Your Resend account has used up its email quota. Wait until it renews, or change the plan." },
  { answer: /^403/u, meaning: "Resend refused the email. Check the API key and the domain of EMAIL_FROM at resend.com.", setup: true },
  { answer: /^429/u, meaning: "Resend got too many requests at once. Try again in a minute." },
  { answer: /^5\d\d/u, meaning: "Resend has a problem of its own. Try again in a few minutes." },
  { answer: /^\d{3} /u, meaning: "Resend refused the email." },
];

const refusalOf = (error: string) => REFUSALS.find(({ answer }) => answer.test(error));

/** `error` as sendEmail returns it: "403 The example.com domain is not verified.", or a network error without a number. */
export function explainFailure(error: string): string {
  return refusalOf(error)?.meaning ?? "Resend could not be reached. Try again in a minute.";
}

/** Why an email did not go out, for the person whose action sent it. Undefined when it did. */
export function whyNotSent(env: Env, { status, error, reason }: Pick<EmailResult, "status" | "error" | "reason">): string | undefined {
  if (status === "sent") return undefined;
  if (status === "logged") return emailSetup(env).text;
  // Without an answer the email never got as far as Resend.
  return error ? explainFailure(error) : reason;
}

/**
 * Whether Resend has accepted an email since it last complained about the key
 * or the sender. Only this proves that a setup which looks right works. An
 * address that bounced says nothing about the setup, so it is skipped.
 */
export async function emailProven(db: Db): Promise<boolean> {
  const attempts = await db.all<{ status: string; error: string | null }>("SELECT status, error FROM email_log WHERE status <> 'logged' ORDER BY created_at DESC, id DESC LIMIT 50");
  return attempts.find(({ status, error }) => status === "sent" || refusalOf(error ?? "")?.setup)?.status === "sent";
}
