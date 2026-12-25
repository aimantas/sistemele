import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { contentModule } from "@/modules/content/server";
import type { InvoiceActionResult } from "@/modules/invoices/shared/schema";
import type { QuoteSendResult } from "@/modules/quotes/shared/schema";
import { serverModules } from "@/modules/server";
import type { ServerModule } from "@/modules/types.server";
import type { SiteMode } from "@/shared/site";
import { createApp } from "@/worker/app";
import { resetDemoData } from "@/worker/demo";
import { addUser, createTestApp, json, type TestApp } from "./helpers";

/**
 * `site.mode` "internal": no website, only the dashboard and the links sent to
 * customers. The addresses come from the router and the module registry, so a
 * new public route is covered here without a change.
 */

/** The enabled modules, and "content" also in a project that removed it, as doctor suggests: the mode alone must switch it off. */
const modules = [...new Set([...serverModules, contentModule])];

/** What the core answers without sign-in in both modes. Add to this only what staff or customers need without a website. */
const CORE_ADDRESSES = ["GET /", "GET /robots.txt", "GET /health", "GET /brand/logo.svg", "GET /brand/theme", "GET /brand/info.json"];

const forStaff = (path: string) => /^\/(?:app|mcp|api(?!\/public\/))(?:\/|$)/u.test(path);

/** Every address the app answers without sign-in, as "GET /products/:slug". */
function publicAddresses(siteMode: SiteMode): string[] {
  const routes = createApp(modules, { siteMode }).routes.filter(({ method, path }) => method !== "ALL" && !forStaff(path));
  return [...new Set(routes.map(({ method, path }) => `${method} ${path}`))].sort();
}

const customerLinks = modules.flatMap(({ id, customerLinks: links }) => [
  ...(links?.pages?.routes ?? []).map(({ method, path }) => `${method} ${path}`),
  ...(links?.api?.routes ?? []).map(({ method, path }) => `${method} /api/public/${id}${path}`),
]);

let website: TestApp;
let internal: TestApp;
let owner: string;

beforeAll(async () => {
  // Indexing is allowed in both, so only the mode can keep search engines out.
  const env = { ALLOW_INDEXING: "1" };
  [website, internal] = await Promise.all([createTestApp({ env, modules }), createTestApp({ env, modules, siteMode: "internal" })]);
  await Promise.all([resetDemoData(website.db), resetDemoData(internal.db)]);
  owner = await internal.signIn();
});
afterAll(() => Promise.all([website.dispose(), internal.dispose()]));

describe("without a website", () => {
  it("keeps only the core's own addresses and the links sent to customers", () => {
    expect(customerLinks).toEqual(expect.arrayContaining(["GET /q/:token", "GET /i/:token", "POST /api/public/quotes/:token/accept"]));
    expect(publicAddresses("internal")).toEqual([...CORE_ADDRESSES, ...customerLinks].sort());
    expect(publicAddresses("public")).toEqual(expect.arrayContaining(publicAddresses("internal")));
  });

  it("answers 404 at every address of the website", async () => {
    const sitemap = await (await website.request("/sitemap.xml")).text();
    const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/gu)].map(([, url]) => new URL(url!).pathname);
    const fixed = publicAddresses("public").flatMap((route) => (route.startsWith("GET ") && !route.includes(":") ? [route.slice(4)] : []));
    const addresses = new Set([...listed, ...fixed].filter((path) => !CORE_ADDRESSES.includes(`GET ${path}`)));
    expect([...addresses]).toEqual(expect.arrayContaining(["/contact", "/privacy", "/sitemap.xml", "/llms.txt"]));
    for (const path of addresses) {
      const [open, off] = [await website.request(path), await internal.request(path)];
      expect([path, open.status < 400, off.status]).toEqual([path, true, 404]);
    }
  });

  it("opens the dashboard at /", async () => {
    const start = await internal.request("/");
    expect([start.status, start.headers.get("location")]).toEqual([302, "/app"]);
  });

  it("takes no website requests", async () => {
    const inquiry = { method: "POST", json: { name: "Rūta", email: "ruta@example.com", message: "A gate, 1 m" } };
    expect((await website.request("/api/public/crm/inquiries", inquiry)).status).toBe(201);
    const refused = await internal.request("/api/public/crm/inquiries", inquiry);
    expect(refused.status).toBe(404);
    expect(await json(refused)).toEqual({ error: { code: "not_found", message: "Unknown endpoint." } });
  });

  it("sends noindex with every kind of answer", async () => {
    const answers: Array<[path: string, status: number, init?: Parameters<TestApp["request"]>[1]]> = [
      ["/", 302],
      ["/app", 200],
      ["/robots.txt", 200],
      ["/health", 200],
      ["/brand/info.json", 200],
      ["/api/auth/session", 200],
      ["/contact", 404],
      ["/q/unknown", 404],
      ["/api/me", 401],
      ["/api/me", 401, { token: "not-a-token" }],
      ["/mcp", 401, { method: "POST", json: {} }],
      ["/api/public/crm/inquiries", 404, { method: "POST", json: {} }],
      ["/api/crm/contacts", 403, { method: "POST", cookie: owner, headers: { origin: "https://other.example" }, json: {} }],
    ];
    for (const [path, status, init] of answers) {
      const response = await internal.request(path, init);
      expect([path, response.status, response.headers.get("x-robots-tag")]).toEqual([path, status, "noindex, nofollow"]);
    }
    expect((await website.request("/")).headers.get("x-robots-tag")).toBeNull();
  });
});

describe("customer links without a website", () => {
  const header = (html: string) => /<header class="site-header">(.*?)<\/header>/su.exec(html)?.[1] ?? "";

  /** The page names the business and leads nowhere else in the app. */
  function expectStandsAlone(html: string) {
    expect(header(html)).toContain("Sistemėlė");
    expect(html).not.toContain("<nav");
    expect([...html.matchAll(/<a\b[^>]*\bhref="(\/[^"]*)"/gu)].map(([, href]) => href)).toEqual([]);
  }

  it("opens a quote and takes the answer", async () => {
    const sent = await json<QuoteSendResult>(await internal.request("/api/quotes/qt_demo_1/send", { method: "POST", cookie: owner, json: {} }));
    const path = new URL(sent.publicUrl).pathname;
    const quote = await internal.request(path);
    expect(quote.status).toBe(200);
    const html = await quote.text();
    expect(html).toContain("Your answer");
    expectStandsAlone(html);

    const answer = await internal.request(`/api/public/quotes/${path.split("/").pop()}/accept`, { method: "POST", browser: true, body: new URLSearchParams() });
    expect([answer.status, answer.headers.get("location")]).toEqual([303, `${path}?done=accepted`]);
    const thanks = await (await internal.request(`${path}?done=accepted`)).text();
    expect(thanks).toContain("You accepted this quote.");
    expectStandsAlone(thanks);
  });

  it("opens an invoice", async () => {
    const { publicUrl } = await json<InvoiceActionResult>(await internal.request("/api/invoices/inv_demo_1/send", { method: "POST", cookie: owner, json: {} }));
    const invoice = await internal.request(new URL(publicUrl!).pathname);
    expect(invoice.status).toBe(200);
    const html = await invoice.text();
    expect(html).toContain("Amount due");
    expectStandsAlone(html);
  });

  it("does not send a customer with a broken link to the staff sign-in", async () => {
    for (const path of ["/q/unknown", "/i/unknown", "/nothing-here"]) {
      const page = await internal.request(path);
      expect([path, page.status]).toEqual([path, 404]);
      expectStandsAlone(await page.text());
    }
  });

  it("keeps the navigation when there is a website", async () => {
    const html = await (await website.request("/i/unknown")).text();
    expect(header(html)).toContain('<a class="brand" href="/">');
    expect(html).toContain('<nav aria-label="Main">');
    expect(html).toContain('<nav aria-label="Footer">');
  });
});

describe("modules without a website", () => {
  const websiteOnly = modules.filter((module) => module.websiteOnly).map((module) => module.id);

  it("switches modules that only fill the website off, with their API and tools", async () => {
    expect(websiteOnly).toContain("content");
    const app = await json<{ modules: Array<{ id: string }> }>(await internal.request("/api/app", { cookie: owner }));
    expect(app.modules.map((module) => module.id)).toEqual(modules.map((module) => module.id).filter((id) => !websiteOnly.includes(id)));
    expect((await internal.request("/api/content/entries", { cookie: owner })).status).toBe(404);

    const tools = await internal.request("/mcp", { method: "POST", token: await internal.createToken(owner), json: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    const names = (await json<{ result: { tools: Array<{ name: string }> } }>(tools)).result.tools.map((tool) => tool.name);
    expect(names).toContain("crm_list_contacts");
    expect(names.filter((name) => websiteOnly.some((id) => name.startsWith(`${id}_`)))).toEqual([]);
  });

  it("counts no website requests in the numbers", async () => {
    const numbers = async (t: TestApp, cookie: string) => (await t.request("/api/metrics", { cookie })).text();
    expect(await numbers(website, await website.signIn())).toContain("from the website");
    expect(await numbers(internal, owner)).not.toMatch(/website/iu);
  });

  it("is the same app when those modules are removed from the config", () => {
    const routes = (enabled: readonly ServerModule[]) => createApp(enabled, { siteMode: "internal" }).routes.map(({ method, path }) => `${method} ${path}`);
    expect(routes(modules.filter((module) => !module.websiteOnly))).toEqual(routes(modules));
  });

  it("lets members edit a product marked for the website, which nobody sees, but not mark one", async () => {
    const product = await internal.db.prepare("SELECT id FROM products WHERE is_public = 1 AND status = 'active' LIMIT 1").first<{ id: string }>();
    const member = async (t: TestApp) => (await addUser(t, "member@example.com", "member"), t.signIn("member@example.com"));
    const patch = { method: "PATCH", json: { priceCents: 1234 } };
    expect((await website.request(`/api/catalog/products/${product!.id}`, { ...patch, cookie: await member(website) })).status).toBe(403);
    const cookie = await member(internal);
    expect((await internal.request(`/api/catalog/products/${product!.id}`, { ...patch, cookie })).status).toBe(200);
    expect((await internal.request("/api/catalog/products", { method: "POST", cookie, json: { sku: "NEW-1", name: "Gate", isPublic: true } })).status).toBe(403);
  });
});

describe("a config from before site.mode", () => {
  it("keeps the website, in requests, in the cron and in the dashboard", async () => {
    vi.resetModules();
    vi.doMock("../sistemele.config", async (original) => {
      const { config } = await original<typeof import("../sistemele.config")>();
      const { mode: _mode, ...site } = config.site as typeof config.site & { mode?: SiteMode };
      return { config: { ...config, site } };
    });
    onTestFinished(() => {
      vi.doUnmock("../sistemele.config");
      vi.resetModules();
    });
    const app = await import("@/worker/app");
    const { createModuleContext } = await import("@/worker/context");
    const { hasWebsite } = await import("@/shared/site");

    expect(app.createApp(modules).routes.map(({ path }) => path)).toEqual(expect.arrayContaining(["/contact", "/sitemap.xml", "/products", "/api/public/crm/inquiries"]));
    expect(app.activeModules(modules)).toEqual(modules);
    expect(createModuleContext({ env: website.env, user: null, modules }).siteMode).toBe("public");
    expect(hasWebsite).toBe(true);
  });
});

describe("npm run doctor", () => {
  /** Runs doctor on this project with the modules CRM and content and a changed config. `own` is the server/index.ts of a module "bookings". */
  function doctor(edit: (config: string) => string, own?: string) {
    const dir = mkdtempSync(join(tmpdir(), "sistemele-doctor-"));
    try {
      for (const path of ["tests", "migrations", "wrangler.jsonc", ".dev.vars.example"]) symlinkSync(join(process.cwd(), path), join(dir, path));
      if (own === undefined) symlinkSync(join(process.cwd(), "src"), join(dir, "src"));
      else {
        mkdirSync(join(dir, "src/modules/bookings/server"), { recursive: true });
        writeFileSync(join(dir, "src/modules/bookings/server/index.ts"), own);
      }
      const config = readFileSync("sistemele.config.ts", "utf8").replace(/^( *modules: )\[[^\]]*\]/mu, `$1${own === undefined ? '["crm", "content"]' : '["bookings"]'}`);
      writeFileSync(join(dir, "sistemele.config.ts"), edit(config));
      return spawnSync(process.execPath, [join(process.cwd(), "scripts/doctor.mjs")], { cwd: dir, encoding: "utf8" });
    } finally {
      rmSync(dir, { recursive: true });
    }
  }
  const line = /^ *mode: "\w+",\n/mu;
  const mode = (value: string) => (config: string) => config.replace(line, `    mode: ${value},\n`);
  const wrong = 'site.mode in sistemele.config.ts must be "public" or "internal"';
  const internalTool = "Internal tool: no public website";

  it("suggests removing modules that only fill the website", () => {
    const advice = 'remove "content" from modules in sistemele.config.ts';
    expect(doctor(mode('"internal"')).stdout).toContain(advice);
    expect(doctor(mode('"public"')).stdout).not.toContain(advice);
  });

  it("reports a mode that does not exist, and accepts a config without one", () => {
    const { status, stdout } = doctor(mode('"private"'));
    expect(status).toBe(1);
    expect(stdout).toContain(wrong);
    const without = doctor((config) => config.replace(line, ""));
    expect([without.status, without.stdout.includes("site.mode")]).toEqual([0, false]);
  });

  it("reads the mode of the site and no other", () => {
    const others = (config: string) => config.replace(/^ {2}site: \{\n/mu, '  payments: { mode: "test" },\n  website: { mode: "test" },\n$&    // mode: "test",\n    social: { mode: "test" },\n');
    for (const edit of [mode("'internal'"), (config: string) => others(mode('"internal"')(config))]) {
      const { stdout } = doctor(edit);
      expect(stdout).toContain(internalTool);
      expect(stdout).not.toContain(wrong);
    }
    expect(doctor((config) => others(config.replace(line, ""))).stdout).not.toMatch(/site\.mode/u);
  });

  it("warns that a module's own public routes are off, unless they are customer links", () => {
    const off = "bookings: its site and publicApi routes are off without a website";
    const routes = (extra = "") => `export const bookingsModule: ServerModule = {\n  id: "bookings",\n  site: bookingsSite,\n${extra}};\n`;
    expect(doctor(mode('"internal"'), routes()).stdout).toContain(off);
    expect(doctor(mode('"public"'), routes()).stdout).not.toContain(off);
    expect(doctor(mode('"internal"'), routes("  customerLinks: { pages: links },\n")).stdout).not.toContain(off);
    expect(doctor(mode('"internal"'), routes("  websiteOnly: true,\n")).stdout).not.toContain(off);
    // The kit's own: a contact form, which belongs to the website.
    expect(doctor(mode('"internal"')).stdout).not.toContain("routes are off");
  });
});
