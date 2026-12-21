import type { FirstRun, MissingPiece } from "@/shared/setup";
import { emailState } from "../email/send";
import { isDemo, isDevelopment, type Env } from "../env";
import type { Db } from "../lib/db";

/** Addresses that become owners. Quotes, spaces and semicolons are forgiven; what is not an address is ignored. */
export function adminEmails(env: Pick<Env, "ADMIN_EMAILS">): string[] {
  return (env.ADMIN_EMAILS ?? "")
    .split(/[\s,;]+/u)
    .map((email) => email.replace(/^["'<]+|["'>]+$/gu, "").toLowerCase())
    .filter((email) => /^[^@]+@[^@]+\.[^@.]+$/u.test(email));
}

/** The placeholder in .dev.vars.example. Nobody receives mail at example.com, so a deployed Worker that still has it has no owner. */
const isPlaceholder = (email: string) => /@(?:[^@]+\.)?example\.(?:com|net|org)$/u.test(email);

/** What the first sign-in needs and this Worker does not have. Development needs no email: the terminal prints the link. */
export function missingVariables(env: Env): MissingPiece[] {
  const missing: MissingPiece[] = [];
  if (!adminEmails(env).some((email) => isDevelopment(env) || !isPlaceholder(email))) missing.push("ADMIN_EMAILS");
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
  if (isDemo(env)) return undefined;
  const missing = missingVariables(env);
  try {
    if (await db.value("SELECT 1 FROM users LIMIT 1")) return undefined;
  } catch (error) {
    // Deployed with `wrangler deploy` alone, so the migrations never ran.
    if (!/no such table/iu.test(String(error))) throw error;
    missing.push("MIGRATIONS");
  }
  return { missing, email: emailState(env) };
}
