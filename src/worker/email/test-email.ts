import { EMAIL_STATES, type TestEmailResult } from "@/shared/email";
import type { ModuleContext } from "@/modules/types.server";
import { appOrigin, isDevelopment } from "../env";
import { enforceRateLimit } from "../lib/rate-limit";
import { renderEmail } from "./layout";
import { emailSetup } from "./send";

/** Sends the signed-in person a real email and says in plain words what the provider answered. */
export async function sendTestEmail(ctx: ModuleContext): Promise<TestEmailResult> {
  const user = ctx.requireRole("admin");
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

/** What Resend's refusals mean and what to do about them, most specific first. Its own words are shown next to ours. */
const REFUSALS: Array<[answer: RegExp, meaning: string]> = [
  [/testing emails/iu, EMAIL_STATES.test_sender.text],
  [/not verified/iu, "Resend has not verified the domain of EMAIL_FROM. Finish that at resend.com/domains, or use an address on a verified domain."],
  [/^401|api key/iu, "Resend does not accept the API key. Create a new one at resend.com/api-keys and set RESEND_API_KEY again."],
  [/invalid `?from/iu, "EMAIL_FROM is not a valid sender. Write it as Name <name@yourdomain.com>."],
  [/quota/iu, "Your Resend account has used up its email quota. Wait until it renews, or change the plan."],
  [/^429/u, "Resend got too many requests at once. Try again in a minute."],
  [/^5\d\d/u, "Resend has a problem of its own. Try again in a few minutes."],
  [/^\d{3} /u, "Resend refused the email."],
];

/** `error` as sendEmail returns it: "403 The example.com domain is not verified.", or a network error without a number. */
export function explainFailure(error: string): string {
  return REFUSALS.find(([answer]) => answer.test(error))?.[1] ?? "Resend could not be reached. Try again in a minute.";
}
