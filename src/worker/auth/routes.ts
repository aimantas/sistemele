import { Hono } from "hono";
import { z } from "zod";
import { newId } from "@/shared/ids";
import { getContext } from "../context";
import { renderEmail } from "../email/layout";
import { appOrigin, isDemo, isDevelopment, type AppEnv, type Env } from "../env";
import { randomToken, sha256Hex } from "../lib/crypto";
import { badRequest, notFound, unauthorized } from "../lib/errors";
import { clientAddressKey, enforceRateLimit } from "../lib/rate-limit";
import { readJson } from "../lib/validate";
import { adminEmails, firstRun } from "./first-run";
import { createSession, destroySession } from "./sessions";

const LINK_MINUTES = 15;

/** The shared account behind "Open the demo". `.invalid` can never receive email. */
export const DEMO_EMAIL = "demo@sistemele.invalid";

/** Only on a local machine in development without email configured. Never on a deployed Worker. */
function canShowDevLink(env: Env, requestUrl: string): boolean {
  const host = new URL(requestUrl).hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
  return isDevelopment(env) && !env.RESEND_API_KEY && local && env.APP_URL.startsWith("http://");
}

const requestSchema = z.object({ email: z.email().max(254).transform((email) => email.trim().toLowerCase()) });
/** Any token, also none: nobody typed it, so a broken link is answered with a sentence instead of field errors. */
const verifySchema = z.object({ token: z.string().catch("") });
/** What randomToken() makes. A link that was cut off or changed on the way does not match. */
const LINK_TOKEN = /^[\w-]{43}$/u;

/**
 * Passwordless sign-in. POST /api/auth/link emails a one-time link to
 * /app/login/verify?token=…; that page POSTs the token to /api/auth/verify.
 * Verification is a POST so email scanners that prefetch links cannot burn it.
 */
export const authRoutes = new Hono<AppEnv>()
  .post("/link", async (c) => {
    if (isDemo(c.env)) throw badRequest("This is a demo. Use Open the demo to sign in.");
    const ctx = getContext(c);
    const { email } = await readJson(c, requestSchema);
    const ip = clientAddressKey(c.req.header("cf-connecting-ip"));
    await enforceRateLimit(ctx.db, `login:ip:${ip}`, 20, 900);
    await enforceRateLimit(ctx.db, `login:email:${(await sha256Hex(email)).slice(0, 32)}`, 5, 900);

    const user = await ctx.db.first<{ id: string; status: string }>("SELECT id, status FROM users WHERE email = ?", [email]);
    const admins = adminEmails(c.env);
    const allowed = user ? user.status === "active" : admins.includes(email);
    let devLink: string | undefined;

    if (allowed) {
      const token = randomToken();
      const url = `${appOrigin(c.env)}/app/login/verify?token=${encodeURIComponent(token)}`;
      const showDevLink = canShowDevLink(c.env, c.req.url);
      const work = (async () => {
        await ctx.db.run("INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)", [
          await sha256Hex(token),
          email,
          new Date(Date.now() + LINK_MINUTES * 60_000).toISOString(),
        ]);
        await ctx.db.run("DELETE FROM login_tokens WHERE expires_at < ?", [new Date(Date.now() - 86_400_000).toISOString()]);
        const content = renderEmail({
          preheader: `Your sign-in link for ${c.env.APP_NAME}. It works once, for ${LINK_MINUTES} minutes.`,
          heading: `Sign in to ${c.env.APP_NAME}`,
          paragraphs: [`Use the button below to sign in. The link works once and expires in ${LINK_MINUTES} minutes.`, "If you did not ask to sign in, ignore this email."],
          action: { label: "Sign in", url },
          footer: `${c.env.APP_NAME} · ${appOrigin(c.env)}`,
        });
        await ctx.sendEmail({ to: email, subject: `Sign in to ${c.env.APP_NAME}`, template: "auth.sign_in_link", ...content });
      })();
      // Known and unknown addresses answer equally fast: the token and email
      // are written after the response (in local development, before it).
      if (showDevLink) {
        await work;
        devLink = url;
      } else ctx.waitUntil(work);
    } else {
      // The page cannot say why without telling strangers who has access. The log can, without the address.
      const reason = user ? "the account is disabled" : admins.length ? "the address is not on the team or in ADMIN_EMAILS" : "the address is not on the team, and ADMIN_EMAILS is not set";
      console.warn(`[email:auth.sign_in_link] not sent: ${reason}`);
    }

    // Same answer whether or not the address exists, so emails cannot be probed.
    return c.json({ ok: true, ...(devLink ? { devLink } : {}) });
  })

  .post("/verify", async (c) => {
    const ctx = getContext(c);
    const { token } = await readJson(c, verifySchema);
    if (!LINK_TOKEN.test(token)) throw badRequest("This sign-in link is incomplete. Copy the whole link from the email, or request a new one.");
    const tokenHash = await sha256Hex(token);
    const row = await ctx.db.first<{ email: string }>(
      `UPDATE login_tokens SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       RETURNING email`,
      [tokenHash],
    );
    if (!row) throw badRequest("This sign-in link has expired or was already used. Request a new one.");

    let user = await ctx.db.first<{ id: string; status: string }>("SELECT id, status FROM users WHERE email = ?", [row.email]);
    if (!user && adminEmails(c.env).includes(row.email)) {
      const id = newId("usr");
      await ctx.db.run("INSERT INTO users (id, email, name, role) VALUES (?, ?, ?, 'owner')", [id, row.email, row.email.split("@")[0]]);
      user = { id, status: "active" };
    }
    if (!user || user.status !== "active") throw unauthorized("This account cannot sign in. Ask an owner for access.");

    await createSession(c, ctx.db, user.id);
    return c.json({ ok: true });
  })

  /** Demo only: signs the visitor in as the shared demo owner. Data resets on the Cron Trigger. */
  .post("/demo", async (c) => {
    if (!isDemo(c.env)) throw notFound("Page");
    const ctx = getContext(c);
    await enforceRateLimit(ctx.db, `demo:ip:${clientAddressKey(c.req.header("cf-connecting-ip"))}`, 30, 900);
    let user = await ctx.db.first<{ id: string }>("SELECT id FROM users WHERE email = ?", [DEMO_EMAIL]);
    if (!user) {
      const id = newId("usr");
      await ctx.db.run("INSERT OR IGNORE INTO users (id, email, name, role) VALUES (?, ?, 'Demo visitor', 'owner')", [id, DEMO_EMAIL]);
      user = await ctx.db.first<{ id: string }>("SELECT id FROM users WHERE email = ?", [DEMO_EMAIL]);
    }
    if (!user) throw badRequest("The demo is resetting. Try again in a minute.");
    await createSession(c, ctx.db, user.id);
    return c.json({ ok: true });
  })

  .post("/logout", async (c) => {
    await destroySession(c, getContext(c).db);
    return c.json({ ok: true });
  })

  .get("/session", async (c) => {
    const user = c.get("user");
    return c.json({ user, demo: isDemo(c.env), setup: user ? undefined : await firstRun(c.env, getContext(c).db) });
  });
