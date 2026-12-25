import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, createTestApp, json, ORIGIN, type TestApp } from "./helpers";

let t: TestApp;
let owner: string;

beforeAll(async () => {
  t = await createTestApp();
  owner = await t.signIn();
});
afterAll(() => t.dispose());

describe("authentication", () => {
  it("rejects anonymous API calls", async () => {
    const response = await t.request("/api/me");
    expect(response.status).toBe(401);
    expect(await json(response)).toMatchObject({ error: { code: "unauthorized" } });
  });

  it("creates the first owner from ADMIN_EMAILS and returns the session", async () => {
    const response = await t.request("/api/me", { cookie: owner });
    expect(await json(response)).toMatchObject({ user: { email: "owner@example.com", role: "owner" } });
  });

  it("answers the same for unknown emails and never issues them a link", async () => {
    const response = await t.request("/api/auth/link", { method: "POST", browser: true, json: { email: "stranger@example.com" } });
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ ok: true });
  });

  it("burns a sign-in link after one use", async () => {
    const link = await json<{ devLink: string }>(await t.request("/api/auth/link", { method: "POST", browser: true, json: { email: "owner@example.com" } }));
    const token = new URL(link.devLink).searchParams.get("token");
    expect((await t.request("/api/auth/verify", { method: "POST", browser: true, json: { token } })).status).toBe(200);
    expect((await t.request("/api/auth/verify", { method: "POST", browser: true, json: { token } })).status).toBe(400);
  });

  it("says what is wrong with a sign-in link instead of pointing at fields", async () => {
    const post = (path: string, body: unknown) => t.request(path, { method: "POST", json: body, headers: { origin: ORIGIN } });
    const refusal = async (body: unknown) => {
      const response = await post("/api/auth/verify", body);
      return { status: response.status, ...(await json<{ error: Record<string, unknown> }>(response)).error };
    };
    const incomplete = { status: 400, code: "bad_request", message: "This sign-in link is incomplete. Copy the whole link from the email, or request a new one." };
    const spent = { status: 400, code: "bad_request", message: "This sign-in link has expired or was already used. Request a new one." };

    await addUser(t, "late@example.com", "member");
    const link = async () => new URL((await json<{ devLink: string }>(await post("/api/auth/link", { email: "late@example.com" }))).devLink).searchParams.get("token")!;
    const token = await link();
    for (const broken of [undefined, null, 5, "", "abc", token.slice(0, -1), `${token}.`]) expect(await refusal({ token: broken })).toEqual(incomplete);
    expect(await refusal({ token: "a".repeat(token.length) })).toEqual(spent);

    expect((await post("/api/auth/verify", { token })).status).toBe(200);
    expect(await refusal({ token })).toEqual(spent);

    const late = await link();
    await t.db.prepare("UPDATE login_tokens SET expires_at = '2020-01-01T00:00:00.000Z' WHERE email = 'late@example.com'").run();
    expect(await refusal({ token: late })).toEqual(spent);
  });

  it("never exposes the dev link outside local development", async () => {
    const prod = await createTestApp({ env: { APP_ENV: "production", APP_URL: "https://example.com" } });
    const response = await prod.request("/api/auth/link", { method: "POST", json: { email: "owner@example.com" }, headers: { origin: "https://example.com" } });
    expect(await json(response)).toEqual({ ok: true });
    await prod.dispose();
  });

  it("blocks cross-site cookie writes", async () => {
    const response = await t.request("/api/me", { method: "PATCH", cookie: owner, json: { name: "X" }, headers: { origin: "https://evil.example" } });
    expect(response.status).toBe(403);
  });

  it("logs out", async () => {
    const cookie = await t.signIn();
    await t.request("/api/auth/logout", { method: "POST", cookie });
    expect((await t.request("/api/me", { cookie })).status).toBe(401);
  });
});

describe("team and roles", () => {
  it("lets admins invite members and blocks members from team admin", async () => {
    const created = await t.request("/api/users", { method: "POST", cookie: owner, json: { email: "member@example.com", role: "member" } });
    expect(created.status).toBe(201);
    const member = await t.signIn("member@example.com");
    expect((await t.request("/api/users", { cookie: member })).status).toBe(403);
  });

  it("keeps at least one owner", async () => {
    const me = await json<{ user: { id: string } }>(await t.request("/api/me", { cookie: owner }));
    const response = await t.request(`/api/users/${me.user.id}`, { method: "PATCH", cookie: owner, json: { role: "member" } });
    expect(response.status).toBe(400);
  });

  it("does not let an admin create owners", async () => {
    await addUser(t, "admin@example.com", "admin");
    const admin = await t.signIn("admin@example.com");
    const response = await t.request("/api/users", { method: "POST", cookie: admin, json: { email: "x@example.com", role: "owner" } });
    expect(response.status).toBe(403);
  });
});

describe("API tokens and MCP", () => {
  it("authenticates with a bearer token and caps its role", async () => {
    const token = await t.createToken(owner, "member");
    const me = await json<{ user: { role: string; via: string } }>(await t.request("/api/me", { token }));
    expect(me.user).toMatchObject({ role: "member", via: "token" });
    expect((await t.request("/api/users", { token })).status).toBe(403);
  });

  it("speaks MCP: initialize, tools/list, tools/call", async () => {
    const token = await t.createToken(owner, "owner");
    const init = await json<{ result: { protocolVersion: string; serverInfo: { name: string } } }>(
      await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } } }),
    );
    expect(init.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "sistemele" } });

    const notification = await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", method: "notifications/initialized" } });
    expect(notification.status).toBe(202);

    const list = await json<{ result: { tools: Array<{ name: string; inputSchema: { type: string } }> } }>(await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 2, method: "tools/list" } }));
    const names = list.result.tools.map((tool) => tool.name);
    expect(names).toContain("core_whoami");
    expect(names).toContain("crm_create_contact");
    expect(list.result.tools.every((tool) => tool.inputSchema.type === "object")).toBe(true);

    const call = await json<{ result: { structuredContent: { user: { email: string } } } }>(
      await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "core_whoami", arguments: {} } } }),
    );
    expect(call.result.structuredContent.user.email).toBe("owner@example.com");
  });

  it("returns tool errors as isError results", async () => {
    const token = await t.createToken(owner, "owner");
    const call = await json<{ result: { isError: boolean } }>(
      await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "crm_create_contact", arguments: { name: "" } } } }),
    );
    expect(call.result.isError).toBe(true);
  });

  it("requires a token for MCP", async () => {
    expect((await t.request("/mcp", { method: "POST", json: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status).toBe(401);
  });
});

describe("dashboard layout and settings", () => {
  it("saves and returns a per-user layout", async () => {
    const layout = { version: 1, widgets: [{ id: "w1", type: "core.metric", size: { w: 1, h: 1 }, config: { metric: "crm.open_pipeline_value" } }] };
    expect((await t.request("/api/dashboard/layout", { method: "PUT", cookie: owner, json: layout })).status).toBe(200);
    expect(await json(await t.request("/api/dashboard/layout", { cookie: owner }))).toEqual({ layout });
  });

  it("rejects invalid layouts", async () => {
    const response = await t.request("/api/dashboard/layout", { method: "PUT", cookie: owner, json: { version: 1, widgets: [{ id: "x", type: "y", size: { w: 9, h: 1 } }] } });
    expect(response.status).toBe(422);
  });

  it("stores the business profile", async () => {
    const response = await t.request("/api/settings/business", { method: "PUT", cookie: owner, json: { name: "Acme UAB", iban: "LT00 0000 0000 0000 0000", email: "sales@acme.test" } });
    expect(response.status).toBe(200);
    const stored = await json<{ business: { name: string; currency: string } }>(await t.request("/api/settings/business", { cookie: owner }));
    expect(stored.business).toMatchObject({ name: "Acme UAB", currency: "EUR" });
  });

  it("asks for a VAT rate it can use instead of storing 0", async () => {
    const issuesFor = async (defaultVatRateBps: number | null) => {
      const response = await t.request("/api/settings/business", { method: "PUT", cookie: owner, json: { name: "Acme UAB", defaultVatRateBps } });
      expect(response.status).toBe(422);
      return (await json<{ error: { issues: Record<string, string> } }>(response)).error.issues;
    };
    expect(await issuesFor(null)).toEqual({ defaultVatRateBps: "Enter a VAT rate from 0 to 100%." });
    expect(await issuesFor(95_000)).toEqual({ defaultVatRateBps: "VAT cannot exceed 100%." });
  });

  it("refuses one prefix for quotes and invoices, and says which one to change", async () => {
    const url = "/api/settings/business";
    const stored = async () => (await json<{ business: Record<string, unknown> }>(await t.request(url, { cookie: owner }))).business;
    const save = (fields: Record<string, unknown>) => t.request(url, { method: "PUT", cookie: owner, json: fields });
    const issues = { quotePrefix: "Invoices use this prefix too. Choose another one for quotes." };
    const before = await stored();
    for (const quotePrefix of ["INV", "inv", " I N V "]) {
      const response = await save({ ...before, invoicePrefix: "INV", quotePrefix });
      expect(response.status, quotePrefix).toBe(422);
      expect((await json<{ error: { issues: Record<string, string> } }>(response)).error.issues).toEqual(issues);
    }
    expect(await stored()).toEqual(before);

    // Saved before this rule: the details stay in use, and the next save says what to change.
    await t.db.prepare("UPDATE settings SET value = json_set(value, '$.quotePrefix', 'INV') WHERE key = 'business'").run();
    const old = await stored();
    expect(old).toEqual({ ...before, quotePrefix: "INV" });
    expect((await json<{ error: { issues: Record<string, string> } }>(await save({ ...old, phone: "+370 600 00000" }))).error.issues).toEqual(issues);
    expect((await save({ ...old, phone: "+370 600 00000", quotePrefix: "Q" })).status).toBe(200);
    expect(await stored()).toEqual({ ...before, phone: "+370 600 00000", quotePrefix: "Q" });
  });

  it("computes module metrics", async () => {
    const metrics = await json<{ items: Array<{ key: string; value: number }> }>(await t.request("/api/metrics", { cookie: owner }));
    expect(metrics.items.map((m) => m.key)).toContain("crm.open_pipeline_value");
  });
});

describe("error messages", () => {
  const EMAIL = "Enter a valid email, like name@company.com.";

  it("tells people what to fix on the sign-in, invite, API token and company forms", async () => {
    const issues = async (method: string, path: string, body: unknown) => {
      const response = await t.request(path, { method, cookie: owner, json: body });
      expect(response.status).toBe(422);
      return (await json<{ error: { issues: Record<string, string> } }>(response)).error.issues;
    };
    expect(await issues("POST", "/api/auth/link", { email: "ruta@" })).toEqual({ email: EMAIL });
    expect(await issues("POST", "/api/users", { email: "" })).toEqual({ email: EMAIL });
    expect(await issues("POST", "/api/api-tokens", { name: " ", role: "boss" })).toEqual({ name: "Give the token a name.", role: "Choose one of: owner, admin, member." });
    expect(await issues("PUT", "/api/settings/business", { name: "", email: "acme", website: "a".repeat(201), paymentTermsDays: 400 })).toEqual({
      name: "Fill this in.",
      email: EMAIL,
      website: "Use at most 200 characters.",
      paymentTermsDays: "Enter a number from 0 to 365.",
    });
  });

  it("gives agents the same sentences", async () => {
    const token = await t.createToken(owner, "member");
    const response = await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "crm_list_contacts", arguments: { limit: 1000 } } } });
    expect(JSON.stringify(await json(response))).toContain("Enter a number from 1 to 100.");
  });
});

describe("public site and discovery", () => {
  it("server-renders the home page with SEO tags", async () => {
    const response = await t.request("/");
    const html = await response.text();
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(html).toContain("<h1");
    expect(html).toContain('rel="canonical" href="http://localhost/"');
    expect(html).toContain('application/ld+json');
  });

  it("answers Markdown to agents", async () => {
    const response = await t.request("/", { headers: { accept: "text/markdown" } });
    expect(response.headers.get("content-type")).toContain("text/markdown");
  });

  it("serves sitemap, robots and llms.txt", async () => {
    expect(await (await t.request("/sitemap.xml")).text()).toContain("<loc>http://localhost/</loc>");
    expect(await (await t.request("/robots.txt")).text()).toContain("Disallow: /");
    expect(await (await t.request("/llms.txt")).text()).toContain("crm_list_contacts");
  });

  it("returns a real 404 page", async () => {
    const response = await t.request("/missing-page", { headers: { accept: "text/html" } });
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("text/html");
  });

  it.each(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])("answers %s on an unknown API address with a JSON 404", async (method) => {
    const answer = async (path: string, cookie?: string) => {
      const response = await t.request(path, { method, cookie, headers: { origin: ORIGIN } });
      expect(response.headers.get("content-type"), path).toBe("application/json");
      return { status: response.status, ...(await json<{ error: { code: string; message: string } }>(response)).error };
    };
    const unknown = { status: 404, code: "not_found", message: "Unknown endpoint." };
    for (const path of ["/api", "/api/nope", "/api/crm/nope", "/api/team/nope"]) expect(await answer(path, owner), path).toEqual(unknown);
    // Sign-in and public addresses answer without a session too; the rest of the API asks for one first.
    for (const path of ["/api/public/nope", "/api/public/crm/nope", "/api/auth/nope"]) expect(await answer(path), path).toEqual(unknown);
    expect(await answer("/api/nope")).toMatchObject({ status: 401, code: "unauthorized" });
  });

  it("checks the token and the sending site before it says an API address is unknown", async () => {
    const refusal = async (init: Parameters<TestApp["request"]>[1]) => {
      const response = await t.request("/api/crm/nope", init);
      return [response.status, (await json<{ error: { code: string } }>(response)).error.code];
    };
    expect(await refusal({ token: "sk_wrong" })).toEqual([401, "unauthorized"]);
    expect(await refusal({ method: "POST", cookie: owner, headers: { origin: "https://evil.example" } })).toEqual([403, "forbidden"]);
    expect(await refusal({ token: await t.createToken(owner, "member", { modules: ["catalog"] }) })).toEqual([403, "forbidden"]);
  });

  it("serves the dashboard shell with noindex", async () => {
    const response = await t.request("/app/crm/contacts");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
  });
});

describe("static assets", () => {
  it("adds security headers to immutable asset responses", async () => {
    const assets = await createTestApp({
      env: {
        ASSETS: {
          fetch: async () => {
            const response = await fetch("data:text/javascript,export{}");
            return response; // fetch() responses have immutable headers
          },
        } as unknown as Fetcher,
      },
    });
    const response = await assets.request("/src/app/main.tsx");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    await assets.dispose();
  });
});

describe("Deploy to Cloudflare defaults", () => {
  it("uses the request origin when APP_URL is empty and survives a missing ADMIN_EMAILS", async () => {
    const bare = await createTestApp({ env: { APP_URL: "", ADMIN_EMAILS: undefined } });
    const home = await (await bare.request("/")).text();
    expect(home).toContain('rel="canonical" href="http://localhost/"');
    const link = await bare.request("/api/auth/link", { method: "POST", browser: true, json: { email: "nobody@example.com" } });
    expect(link.status).toBe(200);
    await bare.dispose();

    const withAdmin = await createTestApp({ env: { APP_URL: "" } });
    const cookie = await withAdmin.signIn();
    expect(cookie).toMatch(/^sistemele_session=/u);
    await withAdmin.dispose();
  });
});
