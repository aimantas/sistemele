import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { z } from "zod";
import { serverModules } from "@/modules/server";
import { defineTool, type ServerModule } from "@/modules/types.server";
import type { ApiErrorBody } from "@/shared/api";
import type { InviteResult } from "@/shared/email";
import type { AppEnv } from "@/worker/env";
import { randomToken } from "@/worker/lib/crypto";
import { logError } from "@/worker/lib/errors";
import { createTestApp, json, type TestApp } from "./helpers";

/** What a bug or a broken database looks like: an error nobody planned, with a person in its text. */
function breaks(): never {
  throw new Error("boom for ona@example.com", { cause: new Error("no row for jonas@example.com") });
}

const probe: ServerModule = {
  id: "probe",
  name: "Probe",
  description: "Fails on purpose.",
  api: new Hono<AppEnv>().post("/json", async (c) => c.json(await c.req.json())).all("/*", breaks),
  site: new Hono<AppEnv>().get("/probe/*", breaks),
  tools: [defineTool({ name: "probe_break", title: "Break", description: "Fails.", input: z.object({}), readOnly: true, run: async () => breaks() })],
  home: async () => breaks(),
  siteMenu: async () => breaks(),
  metrics: [{ key: "probe.broken", label: "Broken", description: "Fails.", format: "number", compute: async () => breaks() }],
  events: { "contact.created": async () => breaks() },
};

const SENTENCE = /^Something went wrong on our side\. Try again\. If it happens again, tell us this code: ([0-9a-z]{8})$/u;

let t: TestApp;
let owner: string;
let ownerId: string;
let token: string;
let log: MockInstance<typeof console.error>;

beforeAll(async () => {
  t = await createTestApp({ modules: [...serverModules, probe] });
  owner = await t.signIn();
  ownerId = (await t.db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").first<{ id: string }>())!.id;
  token = await t.createToken(owner, "owner");
});
afterAll(() => t.dispose());
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

/** Each logged line as the Worker log shows it. */
const logged = () => log.mock.calls.map((parts) => parts.map((part) => (part instanceof Error ? part.stack : String(part))).join(" "));

/** The code in the answer, after checking that the person reads the same one and that one line of the log has it. */
function traced(body: ApiErrorBody): { id: string; line: string } {
  const id = SENTENCE.exec(body.error.message)?.[1];
  expect(id, body.error.message).toBeDefined();
  expect(body.error).toMatchObject({ code: "internal_error", id });
  expect(logged()).toHaveLength(1);
  const [line] = logged();
  expect(line).toContain(id);
  return { id: id!, line };
}

const callTool = async (name: string, args = {}) => {
  const response = await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
  return (await json<{ result: { isError?: boolean; content: Array<{ text: string }>; structuredContent: unknown } }>(response)).result;
};

describe("an unexpected error", () => {
  it("of an endpoint gives the person a code that finds it in the log", async () => {
    const response = await t.request("/api/probe/orders/7?email=rasa@example.com", { method: "POST", cookie: owner, json: {} });
    expect(response.status).toBe(500);
    const { line } = traced(await json<ApiErrorBody>(response));
    expect(line.split("\n")[0]).toMatch(new RegExp(` POST /api/probe/orders/7 user=${ownerId} Error: boom for `, "u"));
  });

  it("of an MCP tool does the same, and the log names the tool", async () => {
    const result = await callTool("probe_break");
    expect(result.isError).toBe(true);
    const body = result.structuredContent as ApiErrorBody;
    const { line } = traced(body);
    expect(result.content[0].text).toBe(body.error.message);
    expect(line.split("\n")[0]).toMatch(new RegExp(` POST /mcp probe_break user=${ownerId} Error: boom for `, "u"));
  });

  it("is logged with its stack and its cause, without email addresses", async () => {
    await t.request("/api/probe/ona%40example.com", { cookie: owner });
    const [line] = logged();
    expect(line).toContain("Error: boom for [address]");
    expect(line).toContain("Error: no row for [address]");
    expect(line).toMatch(/at (?:Object\.)?breaks \(.*tests\/errors\.test\.ts:\d+:\d+\)/u);
    expect(line).toContain("/node_modules/hono/");
    expect(line).toContain("GET /api/probe/[address] ");
    expect(line).not.toMatch(/example\.com/u);
  });

  it("gets a new code each time", async () => {
    const codes = new Set<string>();
    for (let i = 0; i < 3; i++) {
      codes.add(traced(await json<ApiErrorBody>(await t.request("/api/probe", { cookie: owner }))).id);
      log.mockClear();
    }
    expect(codes.size).toBe(3);
  });

  it("on a customer's private link never puts the link in the log", async () => {
    const app = await createTestApp();
    try {
      await app.db.batch(["quotes", "invoices"].map((table) => app.db.prepare(`ALTER TABLE ${table} RENAME TO ${table}_gone`)));
      const secret = randomToken();
      for (const [method, path] of [["GET", "/q/:token"], ["GET", "/i/:token"], ["POST", "/api/public/quotes/:token/accept"], ["POST", "/api/public/quotes/:token/decline"]]) {
        const response = await app.request(path.replace(":token", secret), { method });
        expect(response.status, path).toBe(500);
        const { line } = traced(await json<ApiErrorBody>(response));
        expect(line.split("\n")[0]).toMatch(new RegExp(` ${method} ${path.replace(":token", "\\[token\\]")} Error: `, "u"));
        expect(line).not.toContain(secret);
        log.mockClear();
      }
    } finally {
      await app.dispose();
    }
  });

  it("keeps ids and long page addresses readable", async () => {
    for (const path of ["/probe/how-to-choose-a-wooden-floor-for-a-house-with-underfloor-heating", "/probe/ct_01jdq8w3k9x7v2m4n6p8r0s2t4"]) {
      await t.request(path);
      expect(logged()[0]).toContain(` GET ${path} Error: `);
      log.mockClear();
    }
  });
});

describe("what the log leaves out", () => {
  it("is the piece of the body that JSON.parse quotes", async () => {
    // The start, the whole, the middle and the end of a body, one over several lines and one that starts at a quote.
    for (const body of ["Jonas Jonaitis 861234567", "Jonas", '{"phone":"8", "name": Jonas Jonaitis, "id": 1}', '{"id":12345678,"name": Jonas}', '{\n"name":\nJonas\nJonaitis\n8612}', '{"name":1}'.replace("1", "'Jonas'")]) {
      await t.request("/api/probe/json", { method: "POST", cookie: owner, body, headers: { "content-type": "application/json" } });
      expect(logged(), body).toHaveLength(1);
      expect(logged()[0]).toMatch(/ SyntaxError: Unexpected token '.', \[text\] is not valid JSON\n {4}at JSON\.parse/u);
      expect(logged()[0]).not.toMatch(/Jona|861|name/u);
      log.mockClear();
    }
  });

  it("is an email address, also when a card, a page section, a menu or an event fails", async () => {
    const app = await createTestApp({ modules: [...serverModules, probe] });
    try {
      const cookie = await app.signIn();
      await app.request("/");
      await app.request("/api/metrics", { cookie });
      await app.request("/api/crm/contacts", { method: "POST", cookie, json: { name: "Rasa" } });
      expect(logged().map((line) => line.split(" Error: ")[0]).sort()).toEqual(["Home page section from probe failed", "Site menu failed", "[core] metric probe.broken failed", "[events] probe failed on contact.created (attempt 1)"]);
      for (const line of logged()) {
        expect(line).toContain("Error: boom for [address]");
        expect(line).not.toContain("example.com");
      }
    } finally {
      await app.dispose();
    }
  });

  it("goes for every error the Worker logs", () => {
    const dir = join(process.cwd(), "src/worker");
    const raw = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/u.test(file))
      .flatMap((file) => readFileSync(join(dir, file), "utf8").split("\n").filter((line) => /console\.\w+\(.*,\s*[\w.]+\)/u.test(line)).map((line) => `${file}: ${line.trim()}`));
    expect(raw, "use logError").toEqual([]);
  });
});

describe("logError", () => {
  const line = (error: unknown) => {
    logError("[probe] failed", error);
    return logged().at(-1)!;
  };

  it("follows the causes, and stops when they go in a circle", () => {
    const chain = new Error("first", { cause: new Error("second", { cause: new Error("third for ona@example.com") }) });
    expect(line(chain)).toMatch(/^\[probe\] failed Error: first\n[^]*\nCaused by: Error: second\n[^]*\nCaused by: Error: third for \[address\]\n/u);
    const circle = new Error("circle");
    circle.cause = circle;
    expect(line(circle).split("Caused by:").length).toBeLessThan(10);
  });

  it("writes out what is thrown without being an Error", () => {
    expect(line({ status: 503, reason: "busy" })).toBe('[probe] failed {"status":503,"reason":"busy"}');
    expect(line("boom")).toBe("[probe] failed boom");
    expect(line(undefined)).toBe("[probe] failed undefined");
    const circle: Record<string, unknown> = {};
    circle.self = circle;
    expect(line(circle)).toBe("[probe] failed [object Object]");
  });
});

describe("an invitation whose email breaks before it is sent", () => {
  it("adds the person, logs the error and does not blame Resend", async () => {
    const app = await createTestApp();
    try {
      const cookie = await app.signIn();
      await app.db.prepare("ALTER TABLE rate_limits RENAME TO rate_limits_gone").run();
      const response = await app.request("/api/users", { method: "POST", cookie, json: { email: "rasa@acme.test" } });
      expect(response.status).toBe(201);
      expect((await json<InviteResult>(response)).email).toEqual({ status: "failed", reason: "Something went wrong while sending it." });
      expect(logged()).toEqual([expect.stringMatching(/^\[email\] not sent Error: D1_ERROR: no such table: rate_limits/u)]);
    } finally {
      await app.dispose();
    }
  });
});

describe("an expected error", () => {
  it("has no code and writes nothing to the log", async () => {
    const answers = [
      await t.request("/api/crm/contacts"),
      await t.request("/api/crm/contacts/ct_missing", { cookie: owner }),
      await t.request("/api/crm/contacts", { method: "POST", cookie: owner, json: { name: "" } }),
    ];
    expect(answers.map((response) => response.status)).toEqual([401, 404, 422]);
    const bodies = await Promise.all(answers.map((response) => json<ApiErrorBody>(response)));
    bodies.push((await callTool("crm_get_contact", { contactId: "ct_missing" })).structuredContent as ApiErrorBody);
    expect(bodies[3].error.code).toBe("not_found");
    for (const { error } of bodies) {
      expect(error).not.toHaveProperty("id");
      expect(error.message).not.toContain("this code");
    }
    expect(log).not.toHaveBeenCalled();
  });
});
