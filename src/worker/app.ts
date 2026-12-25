import { Hono, type Context, type MiddlewareHandler } from "hono";
import { config } from "../../sistemele.config";
import type { Channel } from "@/shared/audit";
import type { SessionUser } from "@/shared/auth";
import { configuredMode, type SiteMode } from "@/shared/site";
import type { ModuleContext, ServerModule } from "@/modules/types.server";
import "@/shared/zod-messages"; // Every schema, MCP tools included, explains its errors in plain words.
import { authRoutes } from "./auth/routes";
import { bearerToken, hasSessionCookie, TOKEN_CHALLENGE, userFromApiToken, userFromSession } from "./auth/sessions";
import { enforceTokenAccess, enforceTokenModule } from "./auth/token-scope";
import { createModuleContext } from "./context";
import { coreRoutes } from "./core/routes";
import { appOrigin, isDevelopment, isIndexable, type AppEnv } from "./env";
import { Db } from "./lib/db";
import { forbidden, handleError, unauthorized } from "./lib/errors";
import { validateModules } from "./lib/validate-modules";
import { mcpRoutes, mcpUnauthorized } from "./mcp/routes";
import { brandRoutes } from "./site/brand";
import { discoveryRoutes, serviceRoutes } from "./site/discovery";
import { docsRoutes } from "./site/docs/routes";
import { renderNotFound, sitePages } from "./site/pages";
import { setSiteNavigation } from "./site/render";

const isApi = (path: string) => path === "/api" || path.startsWith("/api/");
const isSignInApi = (path: string) => path.startsWith("/api/auth/");
const isPublicApi = (path: string) => isSignInApi(path) || path.startsWith("/api/public/");

function waitUntilFor(c: Context<AppEnv>): ((promise: Promise<unknown>) => void) | undefined {
  try {
    const executionCtx = c.executionCtx;
    return (promise) => executionCtx.waitUntil(promise);
  } catch {
    return undefined;
  }
}

/** 401 for a mistyped, revoked, expired or malformed API token, in the error format of the endpoint. */
function refuseToken(c: Context<AppEnv>, why: "invalid" | "expired"): Response {
  const message = why === "expired" ? "This API token has expired. Create a new one in Settings → API & agents." : "This API token is not valid. Check it, or create a new one in Settings → API & agents.";
  if (c.req.path === "/mcp") return mcpUnauthorized(c, message);
  c.header("WWW-Authenticate", TOKEN_CHALLENGE);
  throw unauthorized(message);
}

/** The way in, for the audit log. */
function channelOf(c: Context<AppEnv>, user: SessionUser | null): Channel {
  if (c.req.path === "/mcp") return "mcp";
  if (user?.via === "token") return "api";
  // Signed in or not: the contact form is the website, not the admin panel.
  return user && !isPublicApi(c.req.path) ? "dashboard" : "public";
}

/** Resolves the user (API token first, then session cookie) and builds the module context. */
function contextMiddleware(modules: readonly ServerModule[], siteMode: SiteMode): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    let user: SessionUser | null = null;
    if (isApi(c.req.path) || c.req.path === "/mcp") {
      const db = new Db(c.env.DB);
      // A request that sends a bearer token is judged by it alone: a bad token
      // is refused here, on public routes too, and never falls back to the
      // session cookie. Other schemes, such as HTTP basic auth in front of a
      // staging copy, are not for this app, so the cookie counts.
      const token = bearerToken(c.req.header("authorization"));
      if (token === null) user = await userFromSession(c, db);
      else {
        const owner = await userFromApiToken(db, token);
        if (typeof owner === "string") return refuseToken(c, owner);
        user = owner;
      }
    }
    c.set("user", user);
    c.set("moduleContext", createModuleContext({ env: c.env, user, channel: channelOf(c, user), modules, siteMode, waitUntil: waitUntilFor(c) }));
    await next();
  };
}

/** Where the request comes from, by the headers only browsers send. Agents, scripts and servers send neither: "unknown". */
function requestSource(c: Context<AppEnv>): "own-site" | "other-site" | "unknown" {
  const origin = c.req.header("origin");
  if (origin) return origin === appOrigin(c.env) || origin === new URL(c.req.url).origin ? "own-site" : "other-site";
  const site = c.req.header("sec-fetch-site");
  if (!site || site === "none") return "unknown";
  return site === "same-origin" ? "own-site" : "other-site";
}

/**
 * Stops other websites from writing through a visitor's browser. A write from
 * another site is always refused. One that does not say where it comes from is
 * refused only if it carries the session cookie or calls a sign-in route (a
 * foreign page must not sign anyone in to another account); otherwise
 * requireSignedIn or the public route judges it. No browser sends an API token
 * on its own, so a request with a valid one skips the check, except on the
 * sign-in routes, which are about the cookie.
 */
const csrfGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  const method = c.req.method;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
  const signIn = isSignInApi(c.req.path);
  if (c.get("user")?.via === "token" && !signIn) return next();
  const source = requestSource(c);
  if (source === "own-site" || (source === "unknown" && !signIn && !hasSessionCookie(c))) return next();
  throw forbidden("Cross-site request blocked.");
};

const requireSignedIn: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isPublicApi(c.req.path) && !c.get("user")) throw unauthorized();
  await next();
};

/**
 * APP_URL may be left empty (the Deploy to Cloudflare button does): links,
 * cookies and emails then use the address the request came to.
 */
const appUrlFallback: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.env.APP_URL?.trim()) {
    const url = new URL(c.req.url);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname.endsWith(".localhost");
    // Deployed copies are always https, even if a request arrives over http: links and the Secure cookie depend on it.
    c.env = { ...c.env, APP_URL: local ? url.origin : `https://${url.host}` };
  }
  await next();
};

const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  // Responses from env.ASSETS (and fetch) have immutable headers; copy before editing.
  c.res = new Response(c.res.body, c.res);
  const headers = c.res.headers;
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), interest-cohort=()");
  if (!isDevelopment(c.env)) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    if ((headers.get("Content-Type") ?? "").includes("text/html")) {
      headers.set(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
      );
    }
  }
  if (isApi(c.req.path)) headers.set("Cache-Control", headers.get("Cache-Control") ?? "no-store");
  // Previews and development copies are never indexed (robots.txt also disallows them), unless ALLOW_INDEXING is set.
  if (!isIndexable(c.env)) headers.set("X-Robots-Tag", "noindex, nofollow");
};

/** Keeps every answer of an internal tool out of search engines, in production and with ALLOW_INDEXING too. In both, robots.txt lets crawlers in, or they would never read this (./site/discovery.ts). */
const neverIndexed: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.header("X-Robots-Tag", "noindex, nofollow");
};

/** The dashboard SPA shell for /app and /app/*. */
async function serveApp(c: Context<AppEnv>): Promise<Response> {
  const response = await c.env.ASSETS.fetch(new Request(new URL("/", c.req.url)));
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("Cache-Control", "no-cache");
  return new Response(response.body, { status: response.status, headers });
}

/** The modules that run. Without a website, those that only fill it are off, in requests and in the cron (./index.ts). */
export function activeModules(enabled: readonly ServerModule[], siteMode: SiteMode = configuredMode): readonly ServerModule[] {
  return siteMode === "public" ? enabled : enabled.filter((module) => !module.websiteOnly);
}

/** The pages of the public website. Left out when `site.mode` is "internal". */
function mountWebsite(app: Hono<AppEnv>, modules: readonly ServerModule[]): void {
  setSiteNavigation({
    start: [{ label: "Home", href: "/" }, ...(config.site.docs ? [{ label: "Docs", href: "/docs" }] : []), ...modules.flatMap((module) => module.siteLinks ?? [])],
    menus: modules.flatMap((module) => (module.siteMenu ? [(ctx: ModuleContext) => module.siteMenu!(ctx)] : [])),
    end: modules.some((m) => m.id === "crm") ? [{ label: "Contact", href: "/contact" }] : [],
  });
  app.route("/", discoveryRoutes(modules));
  app.route("/", sitePages(modules));
  // Before module routes: the content module serves pages at /<slug>.
  if (config.site.docs) app.route("/", docsRoutes(modules));
  for (const module of modules) if (module.site) app.route("/", module.site);
}

/** `siteMode` comes from sistemele.config.ts; tests run both. */
export function createApp(enabled: readonly ServerModule[], { siteMode = configuredMode }: { siteMode?: SiteMode } = {}) {
  validateModules(enabled, siteMode);
  const hasWebsite = siteMode === "public";
  const modules = activeModules(enabled, siteMode);

  const app = new Hono<AppEnv>();
  app.onError(handleError);
  app.notFound((c) => (isApi(c.req.path) ? c.json({ error: { code: "not_found", message: "Unknown endpoint." } }, 404) : renderNotFound(c)));

  if (!hasWebsite) app.use("*", neverIndexed);
  app.use("*", appUrlFallback);
  app.use("*", securityHeaders);
  app.use("*", contextMiddleware(modules, siteMode));
  app.use("/api/*", csrfGuard);
  app.use("/mcp", csrfGuard);
  app.use("/api/*", requireSignedIn);
  app.use("/api/*", enforceTokenAccess);
  for (const module of modules) for (const mount of ["/api", "/api/public"]) app.use(`${mount}/${module.id}/*`, enforceTokenModule(module));

  app.route("/api/auth", authRoutes);
  for (const module of modules) {
    if (module.customerLinks?.api) app.route(`/api/public/${module.id}`, module.customerLinks.api);
    if (hasWebsite && module.publicApi) app.route(`/api/public/${module.id}`, module.publicApi);
  }
  app.route("/api", coreRoutes(modules));
  for (const module of modules) if (module.api) app.route(`/api/${module.id}`, module.api);
  // After every API route and before the site, which would answer with a web page.
  app.all("/api/*", (c) => c.notFound());
  app.route("/mcp", mcpRoutes(modules));

  app.route("/", brandRoutes);
  app.route("/", serviceRoutes);
  for (const module of modules) if (module.customerLinks?.pages) app.route("/", module.customerLinks.pages);
  if (hasWebsite) mountWebsite(app, modules);
  else app.get("/", (c) => c.redirect("/app"));

  app.get("/app", serveApp);
  app.get("/app/*", serveApp);

  // Static files from the build; anything else is a real 404.
  app.all("*", async (c) => {
    if (c.req.method === "GET" || c.req.method === "HEAD") {
      const asset = await c.env.ASSETS.fetch(c.req.raw);
      if (asset.status !== 404) return asset;
    }
    return c.notFound();
  });

  return app;
}
