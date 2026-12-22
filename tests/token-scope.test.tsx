import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { serverModules } from "@/modules/server";
import type { ApiToken, SessionUser } from "@/shared/auth";
import { defaultBusinessProfile } from "@/shared/business";
import type { ServerModule } from "@/modules/types.server";
import { createApp } from "@/worker/app";
import { requireAccountManager, requireEveryModule } from "@/worker/auth/token-scope";
import { processDeliveries } from "@/worker/events/process";
import { addUser, createTestApp, json, type TestApp } from "./helpers";

let t: TestApp;
let owner: string;
let contactId: string;

beforeAll(async () => {
  t = await createTestApp();
  owner = await t.signIn();
  const contact = await t.request("/api/crm/contacts", { method: "POST", cookie: owner, json: { name: "Baltic Build", email: "orders@balticbuild.test" } });
  contactId = (await json<{ id: string }>(contact)).id;
});
afterAll(() => t.dispose());

type Result = { isError?: boolean; content: Array<{ text: string }>; structuredContent: Record<string, unknown> };
const rpc = async <T,>(token: string, method: string, params: object = {}) => (await json<{ result: T }>(await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method, params } }))).result;
const call = (token: string, name: string, args: object = {}) => rpc<Result>(token, "tools/call", { name, arguments: args });
const listed = async (token: string) => (await rpc<{ tools: Array<{ name: string; annotations: { readOnlyHint: boolean } }> }>(token, "tools/list")).tools;
const count = async (table: string) => (await t.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const message = async (response: Response) => (await json<{ error: { message: string } }>(response)).error.message;

/** Every endpoint the app has under /api that needs a sign-in, with something in place of each parameter. */
const endpoints = [
  ...new Set(
    createApp(serverModules)
      .routes.filter(({ method, path }) => method !== "ALL" && path.startsWith("/api/") && !/^\/api\/(?:auth|public)\//u.test(path))
      .map(({ method, path }) => `${method} ${path.replace(/:\w+/gu, "x_1")}`),
  ),
].map((line) => line.split(" ") as [method: string, path: string]);

describe("a read-only token", () => {
  let token: string;
  beforeAll(async () => {
    token = await t.createToken(owner, "owner", { access: "read" });
  });

  it("reads, and is refused on every endpoint that writes", async () => {
    expect((await t.request("/api/crm/contacts", { token })).status).toBe(200);
    expect((await t.request("/api/audit", { token })).status).toBe(200);
    const writes = endpoints.filter(([method]) => method !== "GET");
    expect(writes.length).toBeGreaterThan(40);
    for (const [method, path] of writes) {
      const response = await t.request(path, { method, token, json: {} });
      expect(response.status, `${method} ${path}`).toBe(403);
      expect(await message(response)).toBe("This API token can only read. Use one that can read and write.");
    }
    expect((await t.request("/api/public/crm/inquiries", { method: "POST", token, json: { name: "Rasa", email: "rasa@example.com", message: "Hello" } })).status).toBe(403);
  });

  it("changes nothing with anything it may call", async () => {
    // "Reads only" is a promise of each GET route and each tool marked readOnly; this holds them to it.
    const tables = (await t.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all<{ name: string }>()).results.map(({ name }) => name);
    const snapshot = async () => {
      const rows = await Promise.all(tables.map(async (name) => [name, (await t.db.prepare(`SELECT * FROM "${name}"`).all()).results] as const));
      return JSON.stringify(rows, (key, value: unknown) => (key === "last_used_at" || key === "last_seen_at" ? undefined : value));
    };
    await t.request("/api/me", { token });
    const before = await snapshot();
    for (const [, path] of endpoints.filter(([method]) => method === "GET")) await t.request(path.replace("x_1", contactId), { token });
    const ids = { contactId, leadId: "ld_1", quoteId: "qt_1", invoiceId: "inv_1", productId: "prd_1", entry: "home", query: "baltic" };
    for (const tool of await rpc<{ tools: Array<{ name: string; inputSchema: { properties?: object } }> }>(token, "tools/list").then((result) => result.tools)) {
      const known = Object.keys(tool.inputSchema.properties ?? {});
      await call(token, tool.name, Object.fromEntries(Object.entries(ids).filter(([key]) => known.includes(key))));
    }
    expect(await snapshot()).toBe(before);
  });

  it("sees and runs only the tools that read", async () => {
    const tools = await listed(token);
    expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["core_whoami", "core_list_event_deliveries", "crm_list_contacts", "invoices_list"]));
    expect(tools.every((tool) => tool.annotations.readOnlyHint)).toBe(true);
    const before = await count("contacts");
    const refused = await call(token, "crm_create_contact", { name: "Sneaky" });
    expect(refused).toMatchObject({ isError: true, structuredContent: { error: { code: "forbidden", message: "This API token can only read. Use one that can read and write." } } });
    expect(await count("contacts")).toBe(before);
  });
});

describe("a token for chosen modules", () => {
  let token: string;
  beforeAll(async () => {
    token = await t.createToken(owner, "owner", { modules: ["crm", "catalog"] });
  });

  it("opens those modules and no other, however the address is written", async () => {
    expect((await t.request("/api/crm/contacts", { token })).status).toBe(200);
    expect((await t.request("/api/catalog/products", { method: "POST", token, json: { sku: "A-1", name: "Gate", priceCents: 100 } })).status).toBe(201);
    const others = endpoints.filter(([, path]) => /^\/api\/(?:quotes|invoices|content)(?:\/|$)/u.test(path));
    expect(others.length).toBeGreaterThan(15);
    for (const [method, path] of others) {
      const response = await t.request(path, { method, token, ...(method === "GET" ? {} : { json: {} }) });
      expect(response.status, `${method} ${path}`).toBe(403);
    }
    expect(await message(await t.request("/api/invoices", { token }))).toBe("This API token does not work in Invoices. Create one that does in Settings → API & agents.");
    for (const path of ["/api/%69nvoices", "/api/invoices/", "/api/invoices?limit=1"]) expect([403, 404], path).toContain((await t.request(path, { token })).status);
    expect((await t.request("/api/public/quotes/abc/accept", { method: "POST", token, json: {} })).status).toBe(403);
  });

  it("lists, runs and describes only their tools", async () => {
    const names = (await listed(token)).map((tool) => tool.name);
    expect(new Set(names.map((name) => name.split("_")[0]))).toEqual(new Set(["core", "crm", "catalog"]));
    expect((await call(token, "invoices_list")).content[0]!.text).toContain("does not work in Invoices");
    const { structuredContent } = await call(token, "core_whoami");
    expect(structuredContent).toMatchObject({ user: { role: "owner", token: { access: "write", modules: ["crm", "catalog"], canManage: false } } });
    expect((structuredContent.modules as Array<{ id: string }>).map((module) => module.id)).toEqual(["crm", "catalog"]);
    const { instructions } = await rpc<{ instructions: string }>(token, "initialize", { protocolVersion: "2025-06-18" });
    expect(instructions).toMatch(/This token: CRM and Catalog\. It expires on \d{4}-\d{2}-\d{2}\.$/u);
  });

  it("keeps the others out of search, numbers and what covers every module", async () => {
    await t.request("/api/quotes", { method: "POST", cookie: owner, json: { contactId, lines: [{ description: "Baltic gate", quantity: 1, unitPriceCents: 10_000 }] } });
    const modulesFound = async (init: { token?: string; cookie?: string }) => new Set((await json<{ items: Array<{ module: string }> }>(await t.request("/api/search?q=baltic", init))).items.map((item) => item.module));
    expect(await modulesFound({ cookie: owner })).toEqual(new Set(["crm", "quotes"]));
    expect(await modulesFound({ token })).toEqual(new Set(["crm"]));
    const { available } = await json<{ available: Array<{ key: string }> }>(await t.request("/api/metrics", { token }));
    expect(new Set(available.map((metric) => metric.key.split(".")[0]))).toEqual(new Set(["crm", "catalog"]));
    for (const path of ["/api/audit", "/api/email-log", "/api/events", "/api/setup"]) expect((await t.request(path, { token })).status, path).toBe(403);
    expect((await t.request("/api/settings/email/test", { method: "POST", token, json: {} })).status).toBe(403);
    expect((await call(token, "core_list_event_deliveries")).structuredContent).toMatchObject({ error: { code: "forbidden" } });
  });

  it("still sets off what follows in another module", async () => {
    const product = await json<{ id: string }>(await t.request("/api/catalog/products", { method: "POST", cookie: owner, json: { sku: "BR-10", name: "Bracket", priceCents: 1000, trackStock: true } }));
    await t.request(`/api/catalog/products/${product.id}/movements`, { method: "POST", cookie: owner, json: { reason: "receipt", quantity: 10 } });
    await t.request("/api/settings/business", { method: "PUT", cookie: owner, json: { ...defaultBusinessProfile, email: "sales@acme.test", iban: "LT00 0000 0000 0000 0001" } });
    const invoicesOnly = await t.createToken(owner, "admin", { modules: ["invoices"] });
    const draft = await t.request("/api/invoices", { method: "POST", token: invoicesOnly, json: { contactId, lines: [{ productId: product.id, description: "Bracket", quantity: 4, unitPriceCents: 1000, vatRateBps: 2100 }] } });
    expect(draft.status, await draft.clone().text()).toBe(201);
    const invoice = await json<{ id: string }>(draft);
    expect((await t.request(`/api/invoices/${invoice.id}/issue`, { method: "POST", token: invoicesOnly, json: {} })).status).toBe(200);
    await t.settle();
    const { product: after } = await json<{ product: { stockOnHand: number } }>(await t.request(`/api/catalog/products/${product.id}`, { cookie: owner }));
    expect(after.stockOnHand).toBe(6);
    expect((await t.request(`/api/catalog/products/${product.id}`, { token: invoicesOnly })).status).toBe(403);
  });
});

describe("the expiry date", () => {
  const create = async (body: object) => json<{ id: string; expiresAt: string | null }>(await t.request("/api/api-tokens", { method: "POST", cookie: owner, json: { name: "Agent", ...body } }));
  const days = (expiresAt: string | null) => Math.round((new Date(expiresAt!).getTime() - Date.now()) / 86_400_000);

  it("is 90 days ahead unless you choose another, or none", async () => {
    expect(days((await create({})).expiresAt)).toBe(90);
    expect(days((await create({ expiresInDays: 7 })).expiresAt)).toBe(7);
    expect((await create({ expiresInDays: null })).expiresAt).toBeNull();
    for (const expiresInDays of [0, 366, 1.5, "30"]) expect((await t.request("/api/api-tokens", { method: "POST", cookie: owner, json: { name: "Agent", expiresInDays } })).status, String(expiresInDays)).toBe(422);
  });

  it("ends the token everywhere, with the reason", async () => {
    const token = await t.createToken(owner, "owner");
    expect((await t.request("/api/me", { token })).status).toBe(200);
    await t.db.prepare("UPDATE api_tokens SET expires_at = ? WHERE id = (SELECT id FROM api_tokens ORDER BY created_at DESC, id DESC LIMIT 1)").bind(new Date(Date.now() - 1000).toISOString()).run();
    const refused = await t.request("/api/me", { token, cookie: owner });
    expect(refused.status).toBe(401);
    expect(refused.headers.get("www-authenticate")).toContain("invalid_token");
    expect(await message(refused)).toBe("This API token has expired. Create a new one in Settings → API & agents.");
    const mcp = await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    expect(mcp.status).toBe(401);
    expect(await message(mcp)).toContain("has expired");
    expect((await t.request("/api/public/crm/inquiries", { method: "POST", token, json: { name: "R", email: "r@example.com", message: "Hi" } })).status).toBe(401);
  });
});

describe("taking over", () => {
  const profile = { ...defaultBusinessProfile, name: "Acme", iban: "LT99 9999 9999 9999 9999" };
  const attempts = async (token: string) => {
    const member = `member${Math.random().toString(36).slice(2)}@example.com`;
    await addUser(t, member, "member");
    const other = await json<{ id: string }>(await t.request("/api/api-tokens", { method: "POST", cookie: owner, json: { name: "Other" } }));
    const answers: Record<string, number> = {};
    const attempt = async (what: string, method: string, path: string, body: object = {}) => (answers[what] = (await t.request(path, { method, token, json: body })).status);
    await attempt("invite an owner", "POST", "/api/users", { email: `evil${Math.random().toString(36).slice(2)}@example.com`, role: "owner" });
    await attempt("promote a member", "PATCH", `/api/users/usr_${member}`, { role: "owner" });
    await attempt("bank details", "PUT", "/api/settings/business", profile);
    await attempt("brand", "PUT", "/api/settings/branding", { brandColor: "#112233" });
    await attempt("rename the owner", "PATCH", "/api/me", { name: "Someone else" });
    await attempt("revoke another token", "DELETE", `/api/api-tokens/${other.id}`);
    await attempt("make a token", "POST", "/api/api-tokens", { name: "Forever", role: "owner", expiresInDays: null });
    return answers;
  };

  it("is not possible with an owner's token, however it is made", async () => {
    const iban = async () => (await json<{ business: { iban: string } }>(await t.request("/api/settings/business", { cookie: owner }))).business.iban;
    const before = [await iban(), await count("users WHERE role = 'owner'")];
    const token = await t.createToken(owner, "owner");
    expect(await attempts(token)).toEqual({ "invite an owner": 403, "promote a member": 403, "bank details": 403, brand: 403, "rename the owner": 403, "revoke another token": 403, "make a token": 403 });
    expect([await iban(), await count("users WHERE role = 'owner'")]).toEqual(before);
    expect(await message(await t.request("/api/users", { method: "POST", token, json: { email: "x@example.com" } }))).toBe("This API token cannot manage people, settings or tokens. An owner can allow it when they create a token.");
  });

  it("needs an owner's permission, and even then a token cannot make tokens", async () => {
    const token = await t.createToken(owner, "owner", { canManage: true });
    expect(await attempts(token)).toEqual({ "invite an owner": 201, "promote a member": 200, "bank details": 200, brand: 200, "rename the owner": 200, "revoke another token": 200, "make a token": 403 });
    // The permission goes with the role: an owner who is no longer one cannot leave it behind.
    await t.db.prepare("UPDATE users SET role = 'admin' WHERE email = 'owner@example.com'").run();
    expect((await t.request("/api/settings/business", { method: "PUT", token, json: profile })).status).toBe(403);
    await t.db.prepare("UPDATE users SET role = 'owner' WHERE email = 'owner@example.com'").run();
  });

  it("only an owner can allow, for a token that can use it", async () => {
    await addUser(t, "admin@example.com", "admin");
    const admin = await t.signIn("admin@example.com");
    const ask = async (cookie: string, body: object) => t.request("/api/api-tokens", { method: "POST", cookie, json: { name: "Agent", canManage: true, ...body } });
    expect((await ask(admin, { role: "admin" })).status).toBe(403);
    for (const body of [{ role: "member" }, { role: "admin", access: "read" }]) expect((await ask(owner, body)).status).toBe(400);
    expect((await ask(owner, { role: "admin" })).status).toBe(201);
  });
});

describe("creating a token", () => {
  it("refuses modules that do not exist, and an empty choice", async () => {
    const create = (modules: unknown) => t.request("/api/api-tokens", { method: "POST", cookie: owner, json: { name: "Agent", modules } });
    const unknown = await create(["crm", "nomodule"]);
    expect(unknown.status).toBe(400);
    expect(await json(unknown)).toEqual({ error: { code: "bad_request", message: "There is no module called nomodule.", issues: { modules: `Use one of: ${serverModules.map((module) => module.id).join(", ")}.` } } });
    expect(await json(await create([]))).toMatchObject({ error: { issues: { modules: "Choose at least one module." } } });
  });

  it("writes its limits to the audit log and the list", async () => {
    const { id } = await json<{ id: string }>(await t.request("/api/api-tokens", { method: "POST", cookie: owner, json: { name: "Bookkeeper", access: "read", modules: ["invoices", "quotes", "invoices"], expiresInDays: null } }));
    const audit = await t.db.prepare("SELECT summary FROM audit_log WHERE entity_id = ?").bind(id).first<{ summary: string }>();
    expect(audit?.summary).toBe('Created API token "Bookkeeper" (member, read only, Invoices and Quotes, never expires)');
    const { items } = await json<{ items: ApiToken[] }>(await t.request("/api/api-tokens", { cookie: owner }));
    expect(items.find((item) => item.id === id)).toMatchObject({ role: "member", access: "read", modules: ["invoices", "quotes"], canManage: false, expiresAt: null });
  });

  it("shows a token itself only, and shows its owner what each one can do now", async () => {
    await addUser(t, "leaver@example.com", "owner");
    const leaver = await t.signIn("leaver@example.com");
    const strong = await t.createToken(leaver, "owner", { canManage: true });
    const weak = await t.createToken(leaver, "member", { access: "read", modules: ["crm"] });
    const list = async (init: { cookie?: string; token?: string }) => (await json<{ items: ApiToken[] }>(await t.request("/api/api-tokens", init))).items;
    expect((await list({ token: weak })).map((item) => item.prefix)).toEqual([weak.slice(0, 10)]);
    expect(await list({ token: strong })).toHaveLength(2);
    expect((await list({ cookie: leaver })).find((item) => item.prefix === strong.slice(0, 10))).toMatchObject({ role: "owner", canManage: true });
    await t.db.prepare("UPDATE users SET role = 'member' WHERE email = 'leaver@example.com'").run();
    expect((await list({ cookie: leaver })).find((item) => item.prefix === strong.slice(0, 10))).toMatchObject({ role: "member", canManage: false });
  });

  it("does not outlive the request in an event that is retried", async () => {
    const attempts: string[] = [];
    const grabby: ServerModule = {
      id: "grabby",
      name: "Grabby",
      description: "Test only.",
      events: {
        "contact.created": async (_payload, ctx) => {
          for (const guard of [requireAccountManager, requireEveryModule]) {
            try {
              guard(ctx.requireRole("owner"));
              attempts.push("allowed");
            } catch {
              attempts.push("refused");
            }
          }
          throw new Error("try again");
        },
      },
    };
    const u = await createTestApp({ modules: [...serverModules, grabby] });
    try {
      const token = await u.createToken(await u.signIn(), "owner", { modules: ["crm"] });
      expect((await u.request("/api/crm/contacts", { method: "POST", token, json: { name: "Rasa" } })).status).toBe(201);
      await u.db.prepare("UPDATE event_deliveries SET next_attempt_at = '2026-01-01T00:00:00.000Z' WHERE status = 'pending'").run();
      await processDeliveries(u.env, [...serverModules, grabby]);
    } finally {
      await u.dispose();
    }
    expect(attempts).toEqual(["refused", "refused", "refused", "refused"]);
  });

  it("leaves tokens from before this as they were, except that they cannot take over", async () => {
    const token = await t.createToken(owner, "owner");
    // What the migration gives a row that did not have these columns.
    await t.db.prepare("UPDATE api_tokens SET access = 'write', modules = NULL, expires_at = NULL, can_manage = 0 WHERE id = (SELECT id FROM api_tokens ORDER BY created_at DESC, id DESC LIMIT 1)").run();
    const { user } = await json<{ user: SessionUser }>(await t.request("/api/me", { token }));
    expect(user.token).toMatchObject({ access: "write", modules: null, expiresAt: null, canManage: false });
    expect((await t.request("/api/crm/contacts", { method: "POST", token, json: { name: "Rasa" } })).status).toBe(201);
    expect((await t.request("/api/users", { method: "POST", token, json: { email: "y@example.com" } })).status).toBe(403);
  });
});

describe("Settings → API & agents", () => {
  afterEach(() => vi.unstubAllGlobals());
  // Globs, not imports: the pages need browser types, which the tests' tsconfig leaves out.
  const { ApiSettingsPage } = import.meta.glob<Record<string, ComponentType>>("/src/app/pages/SettingsPages.tsx", { eager: true })["/src/app/pages/SettingsPages.tsx"]!;
  const page = (items: ApiToken[]) => {
    vi.stubGlobal("window", { location: { origin: "https://shop.example" } });
    const client = new QueryClient();
    client.setQueryData(["session"], { user: { id: "usr_1", email: "owner@example.com", name: "Owner", role: "owner" } });
    client.setQueryData(["app-info"], { modules: serverModules.map(({ id, name, description, requires = [] }) => ({ id, name, description, requires })), locale: "en-GB", currency: "EUR" });
    client.setQueryData(["api-tokens"], { items });
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ApiSettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };
  const token: ApiToken = { id: "tok_1", name: "Bookkeeper", prefix: "sk_abcdefg", role: "member", access: "read", modules: ["quotes", "invoices"], canManage: false, expiresAt: "2099-03-01T10:00:00.000Z", createdAt: "2026-12-01T10:00:00.000Z", lastUsedAt: null };

  it("says what each token may do and until when", () => {
    const text = page([token, { ...token, id: "tok_2", expiresAt: "2026-01-01T10:00:00.000Z" }]).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("member · read only · Quotes and Invoices");
    expect(text).toMatch(/Expires: 1 Mar 2099 · not used yet/u);
    expect(text).toContain("Expired");
  });

  it("offers every limit, with an expiry date chosen", () => {
    const html = page([]);
    for (const label of ["Role", "Access", "Expires", "Modules"]) expect(html).toMatch(new RegExp(`<label[^>]*>${label}</label>`, "u"));
    expect(html).toMatch(/<option value="90" selected="">In 90 days<\/option>/u);
    // A new token starts as a member's, which cannot manage anything.
    expect(html).not.toContain("Can manage people and settings");
  });
});
