import type { FirstRun, MissingVariable } from "@/shared/setup";
import { emailState } from "../email/send";
import { isDemo, isDevelopment, type Env } from "../env";
import type { Db } from "../lib/db";

export function adminEmails(env: Pick<Env, "ADMIN_EMAILS">): string[] {
  return (env.ADMIN_EMAILS ?? "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
}

/** What the first sign-in needs and this Worker does not have. Development needs no email: the terminal prints the link. */
export function missingVariables(env: Env): MissingVariable[] {
  const missing: MissingVariable[] = [];
  if (!adminEmails(env).length) missing.push("ADMIN_EMAILS");
  if (isDevelopment(env)) return missing;
  if (!env.RESEND_API_KEY?.trim()) missing.push("RESEND_API_KEY");
  if (!env.EMAIL_FROM?.trim()) missing.push("EMAIL_FROM");
  return missing;
}

/**
 * The state of the first sign-in, for the sign-in page and /health. Only while
 * no person exists: there is no account to protect yet, so it may be said out
 * loud. Undefined afterwards, and in a demo.
 */
export async function firstRun(env: Env, db: Db): Promise<FirstRun | undefined> {
  if (isDemo(env) || (await db.value("SELECT 1 FROM users LIMIT 1"))) return undefined;
  return { missing: missingVariables(env), email: emailState(env) };
}
