import type { Env } from "../env";
import { badRequest } from "./errors";

export interface TurnstileKeys {
  /** Public: the page shows the widget with it. */
  siteKey: string;
  secretKey: string;
}

/**
 * The keys of the optional Cloudflare Turnstile check on public forms, or null
 * while it is off. It needs both: with the secret alone no page can show the
 * widget, so the check would refuse everyone. Read it once per request.
 */
export function turnstileKeys(env: Pick<Env, "TURNSTILE_SITE_KEY" | "TURNSTILE_SECRET_KEY">): TurnstileKeys | null {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim();
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim();
  if (secretKey && !siteKey) console.warn("[turnstile] TURNSTILE_SECRET_KEY is set but TURNSTILE_SITE_KEY is not, so the contact form has no anti-spam check. Set both: docs/deployment.md");
  return siteKey && secretKey ? { siteKey, secretKey } : null;
}

/** Throws unless `token` comes from a visitor who passed the widget. Does nothing while the check is off. */
export async function verifyTurnstile(keys: TurnstileKeys | null, token: unknown, ip: string): Promise<void> {
  if (!keys) return;
  if (typeof token !== "string" || !token) throw notConfirmed();
  const body = new FormData();
  body.append("secret", keys.secretKey);
  body.append("response", token);
  if (ip && ip !== "local") body.append("remoteip", ip);
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  const result = (await response.json().catch(() => ({ success: false }))) as { success?: boolean };
  if (!result.success) throw notConfirmed();
}

function notConfirmed() {
  const message = "Confirm you are human and send again.";
  return badRequest(message, { turnstileToken: message });
}
