import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { roleAtLeast, type Role, type SessionUser, type TokenAccess } from "@/shared/auth";
import type { AppEnv, Env } from "../env";
import { parseJsonColumn, type Db } from "../lib/db";
import { randomToken, sha256Hex } from "../lib/crypto";

const SESSION_DAYS = 30;
const REFRESH_AFTER_DAYS = 1;

/** `__Host-` cookies need HTTPS; plain http://localhost uses an unprefixed name. */
export function sessionCookieName(env: Pick<Env, "APP_URL">): string {
  return env.APP_URL.startsWith("https://") ? "__Host-sistemele_session" : "sistemele_session";
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: string;
}

export async function createSession(c: Context<AppEnv>, db: Db, userId: string): Promise<void> {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.batch([
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)", [
      await sha256Hex(token),
      userId,
      expires.toISOString(),
      (c.req.header("user-agent") ?? "").slice(0, 300),
    ]),
    db.prepare("UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", [userId]),
    db.prepare("DELETE FROM sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"),
  ]);
  setCookie(c, sessionCookieName(c.env), token, {
    httpOnly: true,
    secure: c.env.APP_URL.startsWith("https://"),
    sameSite: "Lax",
    path: "/",
    expires,
  });
}

/** True when the request carries the session cookie, valid or not. */
export function hasSessionCookie(c: Context<AppEnv>): boolean {
  return Boolean(getCookie(c, sessionCookieName(c.env)));
}

export async function userFromSession(c: Context<AppEnv>, db: Db): Promise<SessionUser | null> {
  const token = getCookie(c, sessionCookieName(c.env));
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db.first<UserRow & { expires_at: string }>(
    `SELECT u.id, u.email, u.name, u.role, u.status, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    [tokenHash],
  );
  if (!row || row.status !== "active" || row.expires_at < new Date().toISOString()) return null;

  // Sliding expiry: extend at most once a day to keep writes rare.
  const remainingMs = new Date(row.expires_at).getTime() - Date.now();
  if (remainingMs < (SESSION_DAYS - REFRESH_AFTER_DAYS) * 86_400_000) {
    const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
    await db.run("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", [expires.toISOString(), tokenHash]);
    setCookie(c, sessionCookieName(c.env), token, { httpOnly: true, secure: c.env.APP_URL.startsWith("https://"), sameSite: "Lax", path: "/", expires });
  }
  return { id: row.id, email: row.email, name: row.name, role: row.role, via: "session" };
}

/** WWW-Authenticate on a 401 about API tokens (RFC 6750). */
export const TOKEN_CHALLENGE = 'Bearer realm="sistemele", error="invalid_token"';

/**
 * The token in `Authorization: Bearer …` ("Bearer" in any case), "" when it is
 * missing. Null without the header or with another scheme.
 */
export function bearerToken(header: string | undefined): string | null {
  const match = header?.match(/^bearer(?:\s+(.*))?$/iu);
  return match ? (match[1] ?? "") : null;
}

interface TokenRow extends UserRow {
  token_id: string;
  token_name: string;
  token_role: Role;
  access: TokenAccess;
  modules: string | null;
  expires_at: string | null;
  can_manage: number;
}

/** The token's owner with the token's role and limits, or why it is refused. Whoever holds an expired token may know that it expired. */
export async function userFromApiToken(db: Db, token: string): Promise<SessionUser | "invalid" | "expired"> {
  if (!/^sk_[A-Za-z0-9_-]{20,}$/u.test(token)) return "invalid";
  const row = await db.first<TokenRow>(
    `SELECT u.id, u.email, u.name, u.role, u.status, t.id AS token_id, t.name AS token_name, t.role AS token_role,
            t.access, t.modules, t.expires_at, t.can_manage
     FROM api_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ? AND t.revoked_at IS NULL`,
    [await sha256Hex(token)],
  );
  if (!row || row.status !== "active") return "invalid";
  if (row.expires_at && row.expires_at <= new Date().toISOString()) return "expired";
  await db.run("UPDATE api_tokens SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", [row.token_id]);
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    // A token never grants more than its owner currently has.
    role: roleAtLeast(row.role, row.token_role) ? row.token_role : row.role,
    via: "token",
    token: {
      id: row.token_id,
      name: row.token_name,
      access: row.access,
      // A list that cannot be read opens no module.
      modules: row.modules === null ? null : parseJsonColumn<string[]>(row.modules, []),
      canManage: row.can_manage === 1 && row.role === "owner",
      expiresAt: row.expires_at,
    },
  };
}

export async function destroySession(c: Context<AppEnv>, db: Db): Promise<void> {
  const token = getCookie(c, sessionCookieName(c.env));
  if (token) await db.run("DELETE FROM sessions WHERE token_hash = ?", [await sha256Hex(token)]);
  deleteCookie(c, sessionCookieName(c.env), { path: "/", secure: c.env.APP_URL.startsWith("https://") });
}
