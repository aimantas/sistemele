import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Miniflare } from "miniflare";
import { serverModules } from "@/modules/server";
import type { ModuleContext, ServerModule } from "@/modules/types.server";
import type { SiteMode } from "@/shared/site";
import { createApp } from "@/worker/app";
import type { Env } from "@/worker/env";
import { Db } from "@/worker/lib/db";

/**
 * Test harness: a real D1 database (Miniflare, in memory) with every
 * migration applied, and the real Hono app. No mocks of our own code.
 */
export interface TestApp {
  env: Env;
  db: D1Database;
  /**
   * Fetch against the app. Paths are relative to http://localhost. A request
   * without a cookie is a script's and sends no Origin; `browser: true` makes
   * it one from a page of the site (the contact form, the sign-in page).
   * A cookie means a browser unless the test says `browser: false`.
   */
  request(path: string, init?: RequestInit & { json?: unknown; cookie?: string; token?: string; browser?: boolean }): Promise<Response>;
  /** Signs in through the real magic-link flow and returns the session cookie. */
  signIn(email?: string): Promise<string>;
  /** Creates an API token for a signed-in cookie. */
  /** `limits` are the other fields of POST /api/api-tokens, such as `{ access: "read" }`. */
  createToken(cookie: string, role?: "owner" | "admin" | "member", limits?: Record<string, unknown>): Promise<string>;
  /** Promises passed to waitUntil (emails sent after the response). */
  settle(): Promise<void>;
  dispose(): Promise<void>;
}

export const ORIGIN = "http://localhost";

/** Statements of every migration, or of the files `keep` picks (to test one against older data). */
export function migrationStatements(keep: (file: string) => boolean = () => true): string[] {
  const dir = join(process.cwd(), "migrations");
  return readdirSync(dir)
    .filter((file) => file.endsWith(".sql") && keep(file))
    .sort()
    .flatMap((file) =>
      readFileSync(join(dir, file), "utf8")
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .split(/;\s*(?:\n|$)/u)
        .map((statement) => statement.trim())
        .filter(Boolean),
    );
}

/** `siteMode` is "public" unless a test says otherwise, so the suite also passes in a project that has no website. */
export async function createTestApp(options: { modules?: ServerModule[]; env?: Partial<Env>; siteMode?: SiteMode } = {}): Promise<TestApp> {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: { DB: "test-db" } });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  await db.batch(migrationStatements().map((sql) => db.prepare(sql)));

  const env: Env = {
    DB: db,
    // Stand-in for the static asset server: only the SPA shell exists.
    ASSETS: {
      fetch: async (input: RequestInfo | URL) =>
        new URL(input instanceof Request ? input.url : String(input)).pathname === "/"
          ? new Response("<!doctype html><div id=\"root\"></div>", { headers: { "content-type": "text/html" } })
          : new Response("Not found", { status: 404 }),
    } as unknown as Fetcher,
    APP_NAME: "Sistemele Test",
    APP_URL: ORIGIN,
    APP_ENV: "development",
    EMAIL_FROM: "Test <test@example.com>",
    ADMIN_EMAILS: "owner@example.com",
    ...options.env,
  };
  const app = createApp(options.modules ?? serverModules, { siteMode: options.siteMode ?? "public" });
  const pending: Promise<unknown>[] = [];
  const executionCtx = { waitUntil: (promise: Promise<unknown>) => pending.push(promise), passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

  const request: TestApp["request"] = async (path, init = {}) => {
    const headers = new Headers(init.headers);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(init.json);
    }
    if (init.cookie) headers.set("cookie", init.cookie);
    if (init.token) headers.set("authorization", `Bearer ${init.token}`);
    const method = (init.method ?? "GET").toUpperCase();
    // Browsers send Origin with every write; scripts and agents do not.
    const browser = init.browser ?? Boolean(init.cookie);
    if (browser && !["GET", "HEAD"].includes(method) && !headers.has("origin")) headers.set("origin", ORIGIN);
    return app.fetch(new Request(`${ORIGIN}${path}`, { ...init, method, headers, body }), env, executionCtx);
  };

  const signIn: TestApp["signIn"] = async (email = "owner@example.com") => {
    const link = await request("/api/auth/link", { method: "POST", browser: true, json: { email } });
    const { devLink } = (await link.json()) as { devLink?: string };
    if (!devLink) throw new Error(`No sign-in link for ${email}; add the user first.`);
    const token = new URL(devLink).searchParams.get("token");
    const verified = await request("/api/auth/verify", { method: "POST", browser: true, json: { token } });
    if (verified.status !== 200) throw new Error(`Verify failed: ${verified.status} ${await verified.text()}`);
    const cookie = verified.headers.get("set-cookie")?.split(";")[0];
    if (!cookie) throw new Error("No session cookie");
    return cookie;
  };

  const createToken: TestApp["createToken"] = async (cookie, role = "member", limits = {}) => {
    const response = await request("/api/api-tokens", { method: "POST", cookie, json: { name: "test", role, ...limits } });
    if (response.status !== 201) throw new Error(`No token: ${response.status} ${await response.text()}`);
    return ((await response.json()) as { token: string }).token;
  };

  return {
    env,
    db,
    request,
    signIn,
    createToken,
    settle: async () => {
      await Promise.all(pending.splice(0));
    },
    // Work scheduled with waitUntil finishes before the database goes away.
    dispose: async () => {
      await Promise.allSettled(pending.splice(0));
      await mf.dispose();
    },
  };
}

/** Adds a user directly in the database (for role tests). */
export async function addUser(t: TestApp, email: string, role: "owner" | "admin" | "member"): Promise<void> {
  await t.db.prepare("INSERT INTO users (id, email, name, role) VALUES (?, ?, ?, ?)").bind(`usr_${email}`, email, email.split("@")[0], role).run();
}

/**
 * A context where something else gets in between a service's checks and its
 * write: `between` runs once, right before the service's first `db.run` or
 * `db.batch`. The write is safe only if its SQL repeats the checks.
 */
export function raceBeforeWrite(ctx: ModuleContext, between: () => Promise<unknown>): ModuleContext {
  let raced = false;
  const race = async () => {
    if (raced) return;
    raced = true;
    await between();
  };
  const db = new Db(ctx.db.d1);
  db.run = async (...args) => (await race(), ctx.db.run(...args));
  db.batch = async (...args) => (await race(), ctx.db.batch(...args));
  return { ...ctx, db };
}

export async function json<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
