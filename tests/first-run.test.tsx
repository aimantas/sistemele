import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType, ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Contact } from "@/modules/crm/shared/schema";
import type { QuoteDetail, QuoteSendResult } from "@/modules/quotes/shared/schema";
import { serverModules } from "@/modules/server";
import type { ClientModule } from "@/modules/types.client";
import type { ServerModule } from "@/modules/types.server";
import type { Role, SessionUser } from "@/shared/auth";
import { defaultBusinessProfile } from "@/shared/business";
import { EMAIL_STATES, type EmailSetup, type InviteResult } from "@/shared/email";
import type { FirstRun, SetupInfo } from "@/shared/setup";
import { configuredMode } from "@/shared/site";
import { adminEmails } from "@/worker/auth/first-run";
import { emailState } from "@/worker/email/send";
import { explainFailure } from "@/worker/email/test-email";
import { addUser, createTestApp, json, type TestApp } from "./helpers";

const { InviteNotSent } = import.meta.glob<Record<string, ComponentType<{ email: string; reason?: string }>>>("/src/app/pages/SettingsPages.tsx", { eager: true })["/src/app/pages/SettingsPages.tsx"]!;
const DEPLOYED = { APP_ENV: "production", APP_URL: "https://office.example" };
const TEST_SENDER = "Sistemėlė <onboarding@resend.dev>";
const realFetch = globalThis.fetch;

/** Stands in for Resend: keeps what it was sent and answers as told. Nothing here reaches the network. */
const resend = {
  outbox: [] as Array<{ to: string[]; from: string; subject: string; text: string }>,
  headers: new Headers(),
  answer: (_to: string): Response => Response.json({ id: "re_1" }),
};
const refuse = (status: number, message: string) => () => Response.json({ statusCode: status, message }, { status });

beforeEach(() => {
  resend.outbox = [];
  resend.answer = () => Response.json({ id: "re_1" });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== "https://api.resend.com/emails") return realFetch(input, init);
    const email = JSON.parse(String(init?.body)) as (typeof resend.outbox)[number];
    resend.outbox.push(email);
    resend.headers = new Headers(init?.headers);
    return resend.answer(email.to[0]!);
  });
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Every line logged since the test started. */
const logged = () => (["info", "warn", "error"] as const).flatMap((level) => vi.mocked(console[level]).mock.calls.map((call) => call.map(String).join(" ")));

const callTool = async (t: TestApp, token: string, name: string) =>
  (await json<{ result: { isError?: boolean; structuredContent: Record<string, unknown>; content: Array<{ text: string }> } }>(await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } } }))).result;

describe("staff notices", () => {
  let t: TestApp;
  let owner: string;
  let contact: Contact;
  beforeAll(async () => {
    t = await createTestApp();
    owner = await t.signIn();
    await addUser(t, "admin@example.com", "admin");
    await addUser(t, "member@example.com", "member");
    await addUser(t, "left@example.com", "admin");
    await t.db.prepare("UPDATE users SET status = 'disabled' WHERE email = 'left@example.com'").run();
    contact = await json<Contact>(await t.request("/api/crm/contacts", { method: "POST", cookie: owner, json: { name: "Baltic Build", email: "orders@balticbuild.test" } }));
  });
  afterAll(() => t.dispose());

  const business = (email: string) => t.request("/api/settings/business", { method: "PUT", cookie: owner, json: { ...defaultBusinessProfile, email } });
  // Each from its own address: the form takes five an hour from one.
  let visitor = 0;
  const inquire = (from: string) => t.request("/api/public/crm/inquiries", { method: "POST", headers: { "cf-connecting-ip": `192.0.2.${(visitor += 1)}` }, json: { name: "Rasa", email: from, message: "Do you deliver?" } });
  const told = async (template: string) => {
    await t.settle();
    const rows = await t.db.prepare("SELECT to_address FROM email_log WHERE template = ? ORDER BY to_address").bind(template).all<{ to_address: string }>();
    await t.db.prepare("DELETE FROM email_log").run();
    return rows.results.map((row) => row.to_address);
  };
  const answerQuote = async (answer: "accept" | "decline") => {
    const quote = await json<QuoteDetail>(await t.request("/api/quotes", { method: "POST", cookie: owner, json: { contactId: contact.id, lines: [{ description: "Gate", quantity: 1, unitPriceCents: 10_000 }] } }));
    const { publicUrl } = await json<QuoteSendResult>(await t.request(`/api/quotes/${quote.id}/send`, { method: "POST", cookie: owner, json: {} }));
    expect((await t.request(`/api/public/quotes/${publicUrl.split("/").pop()}/${answer}`, { method: "POST", json: {} })).status).toBe(200);
  };

  it("reach every active owner and admin while the company has no email", async () => {
    await inquire("rasa@example.com");
    expect(await told("crm.inquiry_received")).toEqual(["admin@example.com", "owner@example.com"]);
    // A second message lands on the open lead and is announced too.
    await inquire("rasa@example.com");
    expect(await told("crm.inquiry_received")).toEqual(["admin@example.com", "owner@example.com"]);
    await answerQuote("accept");
    expect(await told("quotes.accepted")).toEqual(["admin@example.com", "owner@example.com"]);
    await answerQuote("decline");
    expect(await told("quotes.declined")).toEqual(["admin@example.com", "owner@example.com"]);
  });

  it("go to the company email alone once it is set", async () => {
    await business("sales@acme.test");
    await inquire("jonas@example.com");
    expect(await told("crm.inquiry_received")).toEqual(["sales@acme.test"]);
    await answerQuote("accept");
    expect(await told("quotes.accepted")).toEqual(["sales@acme.test"]);
    await business("");
  });

  it("go out one by one, so an address that is refused does not cost the others theirs", async () => {
    t.env.RESEND_API_KEY = "re_test_not_used";
    resend.answer = (to) => (to === "owner@example.com" ? refuse(422, "Invalid `to` field.")() : Response.json({ id: "re_1" }));
    await inquire("ona@example.com");
    await t.settle();
    delete t.env.RESEND_API_KEY;
    expect(resend.outbox.map((email) => email.to)).toEqual([["owner@example.com"], ["admin@example.com"]]);
    expect(resend.outbox[1]!.text).toContain("Owners and admins get this because Settings → Company has no email.");
    const rows = await t.db.prepare("SELECT to_address, status FROM email_log ORDER BY to_address").all();
    expect(rows.results).toEqual([
      { to_address: "admin@example.com", status: "sent" },
      { to_address: "owner@example.com", status: "failed" },
    ]);
    await told("crm.inquiry_received");
  });

  it("fall back to the owners and admins when the company email is refused", async () => {
    await business("sales@acme.test");
    t.env.RESEND_API_KEY = "re_test_not_used";
    t.env.EMAIL_FROM = TEST_SENDER;
    // As shipped: the test sender reaches the owner's Resend account and nobody else.
    resend.answer = (to) => (to === "owner@example.com" ? Response.json({ id: "re_1" }) : refuse(403, "You can only send testing emails to your own email address.")());
    await inquire("petras@example.com");
    await t.settle();
    delete t.env.RESEND_API_KEY;
    expect(resend.outbox.map((email) => email.to[0])).toEqual(["sales@acme.test", "owner@example.com", "admin@example.com"]);
    expect(resend.outbox[0]!.text).not.toContain("get this because");
    expect(resend.outbox[1]!.text).toContain("Owners and admins get this because the email in Settings → Company could not be reached.");
    expect(await told("crm.inquiry_received")).toHaveLength(3);
    // The owner's own address as the company email is not tried twice.
    await business("Owner@example.com");
    t.env.RESEND_API_KEY = "re_test_not_used";
    resend.outbox = [];
    resend.answer = refuse(500, "Down");
    await inquire("greta@example.com");
    await t.settle();
    delete t.env.RESEND_API_KEY;
    expect(resend.outbox.map((email) => email.to[0]!.toLowerCase())).toEqual(["owner@example.com", "admin@example.com"]);
    await told("crm.inquiry_received");
    await business("");
  });

  it("are written to the email log when the hourly limit holds them back", async () => {
    const hour = Math.floor(Date.now() / 3_600_000) * 3600;
    await t.db.prepare("INSERT OR REPLACE INTO rate_limits (key, window_start, count) VALUES ('email:system', ?, 299)").bind(hour).run();
    await inquire("darius@example.com");
    await t.settle();
    const rows = await t.db.prepare("SELECT to_address, status, error FROM email_log ORDER BY to_address").all();
    expect(rows.results).toEqual([
      { to_address: "admin@example.com", status: "failed", error: "The hourly limit for automatic emails was reached." },
      { to_address: "owner@example.com", status: "logged", error: null },
    ]);
    await t.db.prepare("DELETE FROM rate_limits").run();
    await told("crm.inquiry_received");
  });

  it("still reach the next person when the email log cannot be written for one", async () => {
    await t.db.prepare("CREATE TRIGGER no_owner BEFORE INSERT ON email_log WHEN NEW.to_address = 'owner@example.com' BEGIN SELECT RAISE(ABORT, 'broken'); END").run();
    await inquire("milda@example.com");
    await t.settle();
    await t.db.prepare("DROP TRIGGER no_owner").run();
    expect(await told("crm.inquiry_received")).toEqual(["admin@example.com"]);
  });

  it("go to ADMIN_EMAILS before anyone has signed in", async () => {
    const fresh = await createTestApp({ env: { ...DEPLOYED, ADMIN_EMAILS: "boss@acme.test", RESEND_API_KEY: "re_test_not_used" } });
    const inquiry = (email: string) => fresh.request("/api/public/crm/inquiries", { method: "POST", json: { name: "Rasa", email, message: "Hello" } });
    await inquiry("rasa@example.com");
    await fresh.settle();
    expect(resend.outbox.map((email) => email.to)).toEqual([["boss@acme.test"]]);
    expect(resend.outbox[0]!.text).toContain("your address is in ADMIN_EMAILS and nobody has signed in yet");
    // Someone who was let go does not come back through ADMIN_EMAILS.
    await addUser(fresh, "boss@acme.test", "owner");
    await fresh.db.prepare("UPDATE users SET status = 'disabled'").run();
    await inquiry("jonas@example.com");
    await fresh.settle();
    expect(resend.outbox).toHaveLength(1);
    await fresh.dispose();
  });

  it("leave a line in the log when there is nobody to tell", async () => {
    const empty = await createTestApp({ env: { ADMIN_EMAILS: "" } });
    const inquiry = await empty.request("/api/public/crm/inquiries", { method: "POST", json: { name: "Rasa", email: "rasa@example.com", message: "Hello" } });
    expect(inquiry.status).toBe(201);
    await empty.settle();
    expect(logged()).toEqual(["[email:crm.inquiry_received] not sent: Settings → Company has no email, and there is no active owner or admin"]);
    await empty.dispose();
  });
});

describe("the state of email", () => {
  it("is ready only with a key and a sender of your own", () => {
    const state = (RESEND_API_KEY: string | undefined, EMAIL_FROM: string, more = {}) => emailState({ RESEND_API_KEY, EMAIL_FROM, APP_ENV: "production", ...more });
    expect(state(undefined, "Acme <office@acme.test>")).toBe("not_connected");
    expect(state(" ", "Acme <office@acme.test>")).toBe("not_connected");
    expect(state("re_key", "")).toBe("not_connected");
    expect(state("re_key", TEST_SENDER)).toBe("test_sender");
    expect(state("re_key", "Onboarding@Resend.dev ")).toBe("test_sender");
    expect(state("re_key", "Acme <office@acme.test>")).toBe("ready");
    expect(state("re_key", "Acme <office@notresend.dev>")).toBe("ready");
    expect(state("re_key", "Acme <office@acme.test>", { APP_ENV: "demo", DEMO_MODE: "1" })).toBe("not_connected");
  });

  it("is the same in the API, the setup checklist and the core tools", async () => {
    const t = await createTestApp({ env: { EMAIL_FROM: TEST_SENDER } });
    const cookie = await t.signIn();
    const token = await t.createToken(cookie, "admin");
    const everywhere = async () => [
      (await json<{ email: EmailSetup }>(await t.request("/api/app", { cookie }))).email,
      (await json<SetupInfo>(await t.request("/api/setup", { cookie }))).email,
      (await callTool(t, token, "core_whoami")).structuredContent.email,
      (await callTool(t, token, "core_setup_status")).structuredContent.email,
    ];
    for (const email of await everywhere()) expect(email).toEqual({ state: "not_connected", text: EMAIL_STATES.not_connected.text, from: TEST_SENDER });
    t.env.RESEND_API_KEY = "re_test_not_used";
    for (const email of await everywhere()) expect(email).toEqual({ state: "test_sender", text: "Resend's test address delivers only to your own Resend account. Add your domain.", from: TEST_SENDER });
    t.env.EMAIL_FROM = "Acme <office@acme.test>";
    for (const email of await everywhere()) expect(email).toMatchObject({ state: "ready", from: "Acme <office@acme.test>" });
    await t.dispose();
  });
});

describe("a test email", () => {
  let t: TestApp;
  let owner: string;
  beforeAll(async () => {
    t = await createTestApp({ env: { APP_NAME: "Acme Office" } });
    owner = await t.signIn();
    t.env.RESEND_API_KEY = "re_test_not_used";
  });
  afterAll(() => t.dispose());
  beforeEach(async () => {
    t.env.EMAIL_FROM = "Acme <office@acme.test>";
    await t.db.prepare("DELETE FROM rate_limits").run();
  });

  const send = (cookie = owner) => t.request("/api/settings/email/test", { method: "POST", cookie, json: {} });

  it("goes to the person who asks, and is logged and audited", async () => {
    const response = await send();
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ status: "sent", message: "Resend accepted the email for owner@example.com. If it is not in your inbox, look in spam." });
    expect(resend.outbox).toMatchObject([{ from: "Acme <office@acme.test>", to: ["owner@example.com"], subject: "Test email from Acme Office" }]);
    const row = await t.db.prepare("SELECT id, status FROM email_log WHERE template = 'core.test_email'").first<{ id: string; status: string }>();
    expect(row?.status).toBe("sent");
    const audit = await t.db.prepare("SELECT summary, entity_id FROM audit_log WHERE action = 'email.tested'").all();
    expect(audit.results).toEqual([{ summary: "Test email to owner@example.com: sent", entity_id: row?.id }]);
  });

  it("does not hide that the test sender reaches nobody else", async () => {
    t.env.EMAIL_FROM = TEST_SENDER;
    const { status, message } = await json<{ status: string; message: string }>(await send());
    expect(status).toBe("sent");
    expect(message).toContain(`Nobody else gets email yet. ${EMAIL_STATES.test_sender.text}`);
    expect(resend.outbox[0]!.text).toContain(EMAIL_STATES.test_sender.text);
  });

  it("names itself, because Resend answers 403 to a request without a User-Agent", async () => {
    await send();
    expect(resend.headers.get("user-agent")).toBe("sistemele");
  });

  it("says what a refusal means, next to the provider's own words", async () => {
    resend.answer = refuse(403, "The acme.test domain is not verified. Please, add and verify your domain on https://resend.com/domains");
    expect(await json(await send())).toEqual({
      status: "failed",
      message: "Resend has not verified the domain of EMAIL_FROM. Finish that at resend.com/domains, or use an address on a verified domain.",
      detail: "403 The acme.test domain is not verified. Please, add and verify your domain on https://resend.com/domains",
    });
    resend.answer = () => {
      throw new TypeError("fetch failed");
    };
    expect(await json(await send())).toEqual({ status: "failed", message: "Resend could not be reached. Try again in a minute.", detail: "fetch failed" });
  });

  it("knows the refusals that a setup runs into", () => {
    const meaning = {
      "403 You can only send testing emails to your own email address (me@acme.test). To send emails to other recipients, please verify a domain at resend.com/domains, and change the `from` address to an email using this domain.": EMAIL_STATES.test_sender.text,
      "401 API key is invalid": "Resend does not accept the API key.",
      "400 API key is invalid": "Resend does not accept the API key.",
      "403 This API key is suspended": "Resend does not accept the API key.",
      "422 Invalid `from` field. The email address needs to follow the `email@example.com` or `Name <email@example.com>` format.": "EMAIL_FROM is not a valid sender.",
      "429 You have exceeded your daily email sending quota.": "Your Resend account has used up its email quota.",
      "429 Too many requests. Please limit the number of requests per second.": "Resend got too many requests at once.",
      "500 An unexpected error occurred.": "Resend has a problem of its own.",
      "422 Resend rejected the email": "Resend refused the email.",
      "403 Resend rejected the email": "Check the API key and the domain of EMAIL_FROM",
      "The hourly limit for automatic emails was reached.": "The hourly limit for email was reached.",
      "Network error": "Resend could not be reached.",
    };
    for (const [answer, words] of Object.entries(meaning)) expect(explainFailure(answer), answer).toContain(words);
  });

  it("admits that nothing was sent while email is not connected", async () => {
    const offline = await createTestApp();
    const cookie = await offline.signIn();
    const response = await offline.request("/api/settings/email/test", { method: "POST", cookie, json: {} });
    expect(await json(response)).toEqual({ status: "logged", message: `${EMAIL_STATES.not_connected.text} This one was printed in the terminal.` });
    expect(resend.outbox).toEqual([]);
    await offline.dispose();
  });

  it("is for admins, five times in ten minutes", async () => {
    const token = await t.createToken(owner, "member");
    expect((await t.request("/api/settings/email/test", { method: "POST", token, json: {} })).status).toBe(403);
    expect((await callTool(t, token, "core_send_test_email")).isError).toBe(true);
    expect(resend.outbox).toEqual([]);

    const admin = await t.createToken(owner, "admin");
    expect((await callTool(t, admin, "core_send_test_email")).structuredContent).toMatchObject({ status: "sent" });
    for (let sent = 1; sent < 5; sent += 1) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
    expect(resend.outbox).toHaveLength(5);
  });
});

describe("an invitation", () => {
  it("says whether the email went out, and adds the person either way", async () => {
    const t = await createTestApp({ env: { EMAIL_FROM: TEST_SENDER } });
    const cookie = await t.signIn();
    const invite = async (email: string) => {
      const response = await t.request("/api/users", { method: "POST", cookie, json: { email } });
      expect(response.status).toBe(201);
      return (await json<InviteResult>(response)).email;
    };
    expect(await invite("ona@acme.test")).toEqual({ status: "logged", reason: EMAIL_STATES.not_connected.text });
    t.env.RESEND_API_KEY = "re_test_not_used";
    expect(await invite("jonas@acme.test")).toEqual({ status: "sent" });
    resend.answer = refuse(403, "You can only send testing emails to your own email address (me@acme.test).");
    expect(await invite("rasa@acme.test")).toEqual({ status: "failed", reason: EMAIL_STATES.test_sender.text });
    // Over the hourly limit the person is still added; a retry would only say they exist.
    await t.db.prepare("UPDATE rate_limits SET count = 100 WHERE key LIKE 'email:user:%'").run();
    expect(await invite("petras@acme.test")).toEqual({ status: "failed", reason: "The hourly limit for email was reached. Try again later." });
    const { items } = await json<{ items: unknown[] }>(await t.request("/api/users", { cookie }));
    expect(items).toHaveLength(5);
    await t.dispose();
  });

  it("shows on the team page why a person got none", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <InviteNotSent email="rasa@acme.test" reason={EMAIL_STATES.test_sender.text} />
      </MemoryRouter>,
    ).replace(/<[^>]+>/g, "");
    expect(html).toContain("rasa@acme.test is on the team. Resend&#x27;s test address delivers only to your own Resend account.");
  });
});

describe("the first sign-in", () => {
  const session = async (t: TestApp) => json<{ user: SessionUser | null; setup?: FirstRun }>(await t.request("/api/auth/session"));
  const health = async (t: TestApp) => json<{ ok: boolean; missing?: string[] }>(await t.request("/health"));

  it("says what is missing, and no address, until the first person exists", async () => {
    const t = await createTestApp({ env: { ...DEPLOYED, ADMIN_EMAILS: "", EMAIL_FROM: TEST_SENDER } });
    expect(await session(t)).toEqual({ user: null, demo: false, setup: { missing: ["ADMIN_EMAILS", "RESEND_API_KEY"], email: "not_connected" } });
    expect((await health(t)).missing).toEqual(["ADMIN_EMAILS", "RESEND_API_KEY"]);

    // The placeholder in .dev.vars.example, and what is no address, make nobody an owner.
    for (const nobody of ["owner@example.com", "me", "acme.test"]) {
      t.env.ADMIN_EMAILS = nobody;
      expect((await session(t)).setup?.missing, nobody).toEqual(["ADMIN_EMAILS", "RESEND_API_KEY"]);
    }
    t.env.ADMIN_EMAILS = "owner@acme.test";
    expect((await session(t)).setup?.missing).toEqual(["RESEND_API_KEY"]);
    expect(await (await t.request("/api/auth/session")).text()).not.toContain("@");

    t.env.RESEND_API_KEY = "re_test_not_used";
    expect((await session(t)).setup).toEqual({ missing: [], email: "test_sender" });
    expect(await health(t)).toEqual({ ok: true, app: "Sistemele Test", environment: "production" });

    t.env.EMAIL_FROM = "";
    expect((await session(t)).setup?.missing).toEqual(["EMAIL_FROM"]);

    // From here on the page and /health say nothing, whatever is missing.
    await addUser(t, "owner@example.com", "owner");
    delete t.env.RESEND_API_KEY;
    expect(await session(t)).toEqual({ user: null, demo: false });
    expect(await health(t)).toEqual({ ok: true, app: "Sistemele Test", environment: "production" });
    await t.dispose();
  });

  it("reads ADMIN_EMAILS the way people write it", () => {
    for (const value of ['"boss@acme.test"', "boss@acme.test; ona@acme.test", "Boss@acme.test ona@acme.test", "Boss <boss@acme.test>, ona@acme.test"]) expect(adminEmails({ ADMIN_EMAILS: value })[0], value).toBe("boss@acme.test");
    expect(adminEmails({ ADMIN_EMAILS: "boss@acme.test;ona@acme.test,,me" })).toEqual(["boss@acme.test", "ona@acme.test"]);
  });

  it("says that the migrations never ran instead of failing", async () => {
    const t = await createTestApp({ env: { ...DEPLOYED, ADMIN_EMAILS: "" } });
    await t.db.prepare("ALTER TABLE users RENAME TO people").run();
    expect((await session(t)).setup?.missing).toEqual(["ADMIN_EMAILS", "RESEND_API_KEY", "MIGRATIONS"]);
    expect((await health(t)).missing).toContain("MIGRATIONS");
    await t.dispose();
  });

  it("needs only ADMIN_EMAILS in development, where the link shows on screen or in the terminal", async () => {
    const t = await createTestApp({ env: { ADMIN_EMAILS: " , " } });
    expect((await session(t)).setup).toEqual({ missing: ["ADMIN_EMAILS"], email: "not_connected" });
    t.env.ADMIN_EMAILS = "owner@example.com";
    expect((await session(t)).setup?.missing).toEqual([]);
    const cookie = await t.signIn();
    expect(await json(await t.request("/api/auth/session", { cookie }))).not.toHaveProperty("setup");
    await t.dispose();

    // Opened from elsewhere, such as through a tunnel: the page shows no link, the terminal does.
    const away = await createTestApp({ env: { APP_URL: "https://office.example" } });
    expect((await session(away)).setup).toEqual({ missing: [], email: "not_connected" });
    const answer = await away.request("/api/auth/link", { method: "POST", json: { email: "owner@example.com" }, headers: { origin: "https://office.example" } });
    expect(await json(answer)).toEqual({ ok: true });
    await away.settle();
    expect(logged().join("\n")).toContain("https://office.example/app/login/verify?token=");
    await away.dispose();
  });

  it("answers every address alike, before and after the first person", async () => {
    const t = await createTestApp({ env: { ...DEPLOYED, ADMIN_EMAILS: "boss@example.com", RESEND_API_KEY: "re_test_not_used" } });
    const ask = async (email: string) => {
      const response = await t.request("/api/auth/link", { method: "POST", json: { email }, headers: { origin: DEPLOYED.APP_URL } });
      const answer = { status: response.status, headers: [...response.headers], body: await response.text() };
      await t.settle();
      return answer;
    };
    const unknown = await ask("stranger@example.com");
    expect(unknown).toMatchObject({ status: 200, body: '{"ok":true}' });
    expect(await ask("boss@example.com")).toEqual(unknown);

    await addUser(t, "member@example.com", "member");
    await addUser(t, "left@example.com", "member");
    await t.db.prepare("UPDATE users SET status = 'disabled' WHERE email = 'left@example.com'").run();
    for (const email of ["member@example.com", "left@example.com", "boss@example.com", "nobody@example.com"]) expect(await ask(email), email).toEqual(unknown);
    expect(resend.outbox.map((email) => email.to[0])).toEqual(["boss@example.com", "member@example.com", "boss@example.com"]);
    await t.dispose();
  });

  it("logs one line with the reason and no address when no link goes out", async () => {
    const t = await createTestApp({ env: { ...DEPLOYED, ADMIN_EMAILS: "boss@example.com" } });
    await addUser(t, "left@example.com", "member");
    await t.db.prepare("UPDATE users SET status = 'disabled' WHERE email = 'left@example.com'").run();
    const lines = async (email: string) => {
      for (const level of ["info", "warn", "error"] as const) vi.mocked(console[level]).mockClear();
      await t.request("/api/auth/link", { method: "POST", json: { email }, headers: { origin: DEPLOYED.APP_URL } });
      await t.settle();
      return logged().map((line) => line.replace("[email:auth.sign_in_link] not sent: ", ""));
    };
    expect(await lines("boss@example.com")).toEqual(["RESEND_API_KEY is not set"]);
    expect(await lines("stranger@example.com")).toEqual(["the address is not on the team or in ADMIN_EMAILS"]);
    expect(await lines("left@example.com")).toEqual(["the account is disabled"]);
    t.env.ADMIN_EMAILS = "";
    expect(await lines("boss@example.com")).toEqual(["the address is not on the team, and ADMIN_EMAILS is not set"]);

    t.env.ADMIN_EMAILS = "boss@example.com";
    t.env.RESEND_API_KEY = "re_test_not_used";
    resend.answer = refuse(403, "You can only send testing emails to your own email address (me@acme.test).");
    expect(await lines("boss@example.com")).toEqual(["403 You can only send testing emails to your own email address ([address])."]);
    resend.answer = () => Response.json({ id: "re_1" });
    expect(await lines("boss@example.com")).toEqual([]);
    await t.dispose();
  });
});

describe("the setup checklist", () => {
  const setup = async (t: TestApp, cookie: string) => json<SetupInfo>(await t.request("/api/setup", { cookie }));
  const done = async (t: TestApp, cookie: string) => (await setup(t, cookie)).steps.filter((step) => step.done).map((step) => step.id);

  it("follows the enabled modules", async () => {
    const full = await createTestApp();
    const cookie = await full.signIn();
    expect((await setup(full, cookie)).steps).toEqual(
      ["core.company", "core.email", "crm.first-lead", "catalog.first-product", "quotes.first-quote", "invoices.details", "content.home-page", "core.agent"].map((id) => ({ id, done: false })),
    );
    await full.dispose();

    const crmOnly = await createTestApp({ modules: serverModules.filter((module) => module.id === "crm") });
    expect((await setup(crmOnly, await crmOnly.signIn())).steps.map((step) => step.id)).toEqual(["core.company", "core.email", "crm.first-lead", "core.agent"]);
    await crmOnly.dispose();
  });

  it("ticks a step when its result is there, not before", async () => {
    const t = await createTestApp();
    const cookie = await t.signIn();
    const post = async <T = { id: string }>(path: string, body: unknown = {}) => {
      const response = await t.request(path, { method: "POST", cookie, json: body });
      expect(response.status, path).toBeLessThan(300);
      return json<T>(response);
    };
    const business = (fields: Record<string, string>) => t.request("/api/settings/business", { method: "PUT", cookie, json: { ...defaultBusinessProfile, ...fields } });

    // A token nobody has used is not a connected agent.
    const token = await t.createToken(cookie, "member");
    expect(await done(t, cookie)).toEqual([]);
    await callTool(t, token, "core_whoami");
    expect(await done(t, cookie)).toEqual(["core.agent"]);

    // The name the kit ships with would be on every quote.
    await business({ email: "sales@acme.test", iban: "LT00 0000 0000 0000 0000" });
    expect(await done(t, cookie)).toEqual(["core.agent"]);
    await business({ name: "Acme", email: "sales@acme.test", iban: "LT00 0000 0000 0000 0000" });
    expect(await done(t, cookie)).toEqual(["core.company", "core.agent"]);
    await business({ name: "Acme", email: "sales@acme.test", iban: "LT00 0000 0000 0000 0000", legalName: "Acme UAB", address: "Gedimino pr. 1, Vilnius" });
    expect(await done(t, cookie)).toEqual(["core.company", "invoices.details", "core.agent"]);

    await t.request("/api/public/crm/inquiries", { method: "POST", json: { name: "Rasa", email: "rasa@example.com", message: "Hello" } });
    await post("/api/catalog/products", { sku: "GATE-1", name: "Gate", priceCents: 10_000 });
    const contact = await post("/api/crm/contacts", { name: "Baltic Build", email: "orders@balticbuild.test" });
    const quote = await post("/api/quotes", { contactId: contact.id, lines: [{ description: "Gate", quantity: 1, unitPriceCents: 10_000 }] });
    const page = await post("/api/content/entries", { type: "page", title: "Home", slug: "home", body: "Welcome." });
    expect(await done(t, cookie)).toEqual(["core.company", "crm.first-lead", "catalog.first-product", "invoices.details", "core.agent"]);

    // A draft quote and a draft or scheduled page are not results yet.
    await post(`/api/quotes/${quote.id}/send`);
    await post(`/api/content/entries/${page.id}/publish`, { publishAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(await done(t, cookie)).not.toContain("content.home-page");
    expect(await done(t, cookie)).toContain("quotes.first-quote");
    await post(`/api/content/entries/${page.id}/publish`);
    expect(await done(t, cookie)).toContain("content.home-page");

    // The test sender reaches only you, so it does not count.
    t.env.RESEND_API_KEY = "re_test_not_used";
    t.env.EMAIL_FROM = TEST_SENDER;
    expect(await done(t, cookie)).not.toContain("core.email");
    // A key and a sender that look right are not proof either.
    t.env.EMAIL_FROM = "Acme <office@acme.test>";
    expect(await done(t, cookie)).not.toContain("core.email");
    expect((await setup(t, cookie)).email.text).toContain("Send a test email to see that it arrives.");
    const test = async () => {
      await t.db.prepare("DELETE FROM rate_limits").run();
      await t.request("/api/settings/email/test", { method: "POST", cookie, json: {} });
    };
    resend.answer = refuse(403, "The acme.test domain is not verified.");
    await test();
    expect(await done(t, cookie)).not.toContain("core.email");
    resend.answer = () => Response.json({ id: "re_1" });
    await test();
    expect((await setup(t, cookie)).steps.every((step) => step.done)).toBe(true);
    // One address that bounces says nothing about the setup; a key that stops working does.
    resend.answer = refuse(422, "Invalid `to` field.");
    await test();
    expect(await done(t, cookie)).toContain("core.email");
    resend.answer = refuse(401, "API key is invalid");
    await test();
    expect(await done(t, cookie)).not.toContain("core.email");
    await t.dispose();
  });

  it("names a module that could not be checked and still answers for the others", async () => {
    const broken: ServerModule = { id: "probe", name: "Probe", description: "Test only.", setup: () => Promise.reject(new Error("no such table: probes")) };
    const t = await createTestApp({ modules: [...serverModules, broken] });
    const info = await setup(t, await t.signIn());
    expect(info.failed).toEqual([{ module: "probe", name: "Probe" }]);
    expect(info.steps).toHaveLength(8);
    expect(JSON.stringify(info)).not.toContain("no such table");
    expect(logged()).toContainEqual(expect.stringMatching(/^\[core\] probe setup failed Error: no such table: probes\n/u));
    await t.dispose();
  });

  it("is for owners and admins", async () => {
    const t = await createTestApp();
    await addUser(t, "member@example.com", "member");
    expect((await t.request("/api/setup", { cookie: await t.signIn("member@example.com") })).status).toBe(403);
    await t.dispose();
  });
});

// Browser code, loaded by path: it is typed with the DOM in tsconfig.app.json, which tests do not have.
const browser = import.meta.glob<Record<string, unknown>>(["/src/app/lib/setup.ts", "/src/app/pages/LoginPage.tsx", "/src/app/pages/SettingsPages.tsx", "/src/app/dashboard/DashboardPage.tsx", "/src/modules/client.ts"], { eager: true });
const { setupChecklist } = browser["/src/app/lib/setup.ts"] as { setupChecklist: (info: SetupInfo, modules?: readonly ClientModule[]) => Array<{ id: string; title: string; text: string; href: string; done: boolean }> };
const { LoginPage, LinkRequested } = browser["/src/app/pages/LoginPage.tsx"] as { LoginPage: ComponentType; LinkRequested: ComponentType<{ email: string; setup?: FirstRun; onReset: () => void }> };
const { EmailSettingsPage } = browser["/src/app/pages/SettingsPages.tsx"] as { EmailSettingsPage: ComponentType };
const { default: DashboardPage } = browser["/src/app/dashboard/DashboardPage.tsx"] as { default: ComponentType };
const { clientModules } = browser["/src/modules/client.ts"] as { clientModules: ClientModule[] };

/** A page as it first shows, with these answers of the API already there. */
function render(page: ReactElement, answers: Record<string, unknown>): string {
  const client = new QueryClient();
  for (const [key, data] of Object.entries(answers)) client.setQueryData([key], data);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>{page}</MemoryRouter>
    </QueryClientProvider>,
  );
  return html.replace(/&#x27;/gu, "'").replace(/&lt;/gu, "<").replace(/&gt;/gu, ">");
}

describe("the sign-in page", () => {
  const signIn = (setup?: FirstRun) => render(<LoginPage />, { session: { user: null, demo: false, setup } });

  it("names what is missing instead of asking for an address it cannot use", () => {
    const html = signIn({ missing: ["ADMIN_EMAILS", "RESEND_API_KEY"], email: "not_connected" });
    expect(html).toContain("Setup is not finished");
    expect(html).toContain("ADMIN_EMAILS");
    expect(html).toContain("RESEND_API_KEY");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("@");
  });

  it("asks for the address once nothing is missing, and warns about the test sender", () => {
    const warning = "it reaches only the email address of your own Resend account";
    for (const html of [signIn({ missing: [], email: "ready" }), signIn()]) {
      expect(html).toContain("Email me a sign-in link");
      expect(html).not.toContain(warning);
    }
    expect(signIn({ missing: [], email: "test_sender" })).toContain(warning);
  });

  it("says what to do when no email comes", () => {
    const answer = (setup?: FirstRun) => render(<LinkRequested email="ruta@example.com" setup={setup} onReset={() => undefined} />, {});
    expect(answer()).toContain("If <strong>ruta@example.com</strong> has access, a sign-in link is on its way.");
    expect(answer()).toContain("No email after two minutes? Check the spelling, or ask your administrator.");
    // The first person has no administrator to ask.
    expect(answer({ missing: [], email: "ready" })).toContain("Only an address in ADMIN_EMAILS gets a link, and the Worker's log says why one was not sent.");
    expect(answer({ missing: [], email: "not_connected" })).toContain("For an address in ADMIN_EMAILS, the terminal prints the link.");
  });
});

describe("the setup checklist in the dashboard", () => {
  const info = (done: string[], email: EmailSetup = { state: "test_sender", text: EMAIL_STATES.test_sender.text, from: TEST_SENDER }): SetupInfo => ({
    email,
    steps: ["core.company", "core.email", ...clientModules.flatMap((module) => module.setupSteps ?? []).map((step) => step.id), "core.agent"].map((id) => ({ id, done: done.includes(id) })),
    failed: [],
  });
  const all = info([]).steps.map((step) => step.id);
  const dashboard = (role: Role, setup?: SetupInfo) =>
    render(<DashboardPage />, {
      session: { user: { id: "usr_1", email: "ruta@example.com", name: "Rūta", role, via: "session" } },
      "dashboard-layout": { layout: { version: 1, widgets: [{ id: "w1", type: "core.getting-started", size: { w: 4, h: 1 } }, { id: "w2", type: "core.quick-actions", size: { w: 2, h: 1 } }] } },
      setup,
    });

  it("has a title and a link for every step the server reports, and nothing else", async () => {
    // The dashboard follows site.mode, so the server must too.
    const t = await createTestApp({ siteMode: configuredMode });
    const { steps } = await json<SetupInfo>(await t.request("/api/setup", { cookie: await t.signIn() }));
    await t.dispose();
    expect(setupChecklist({ ...info([]), steps }).map((step) => step.id)).toEqual(steps.map((step) => step.id));
    expect(all).toEqual(steps.map((step) => step.id));

    const paths = new Set(["/app/settings", "/app/settings/email", "/app/settings/api", ...clientModules.flatMap((module) => module.routes ?? []).map((route) => `/app/${route.path}`)]);
    for (const step of setupChecklist(info([]))) {
      expect(step.title.length, step.id).toBeGreaterThan(0);
      expect(paths.has(step.href.split("?")[0]!), `${step.id}: ${step.href}`).toBe(true);
    }
  });

  it("shows admins what is left and what is done, and can be hidden", () => {
    const html = dashboard("admin", info(["core.company"]));
    expect(html).toContain(`1 of ${all.length} steps done`);
    expect(html).toContain('href="/app/settings/email"');
    expect(html).toContain(EMAIL_STATES.test_sender.text);
    expect(html).toContain("Send your first quote");
    expect(/aria-label="Done".*?<\/ul>/su.exec(html)?.[0]).toContain("Fill in your company details");
    expect(html).toContain('aria-label="Hide Getting started"');
  });

  it("goes away when every step is done, keeps no other card waiting, and is not for members", () => {
    for (const html of [dashboard("owner", info(all)), dashboard("owner"), dashboard("member", info([]))]) {
      expect(html).toContain("Quick actions");
      expect(html).not.toContain("Getting started");
    }
  });

  it("stays while a module could not be checked, and offers Try again", () => {
    const html = dashboard("owner", { ...info(all), failed: [{ module: "quotes", name: "Quotes" }] });
    expect(html).toContain("Some steps could not be checked.");
    expect(html).toContain("Try again");
  });
});

describe("Settings → Email", () => {
  const page = (state: keyof typeof EMAIL_STATES) => render(<EmailSettingsPage />, { setup: { email: { state, text: EMAIL_STATES[state].text, from: TEST_SENDER }, steps: [], failed: [] } });

  it("shows the state, and offers a test once there is something to test", () => {
    for (const state of ["not_connected", "test_sender", "ready"] as const) {
      const html = page(state);
      expect(html).toContain(EMAIL_STATES[state].label);
      expect(html).toContain(EMAIL_STATES[state].text);
      expect(html.includes("Send a test email to me")).toBe(state !== "not_connected");
      expect(html.includes("Verify your domain")).toBe(state !== "ready");
    }
  });

  it("is described in the words of wrangler.jsonc", () => {
    // The shipped sender is the test sender: a new installation must say so.
    const sender = /"EMAIL_FROM": "([^"]+)"/u.exec(readFileSync(resolve(import.meta.dirname, "../wrangler.jsonc"), "utf8"))?.[1] ?? "";
    expect(emailState({ RESEND_API_KEY: "re_key", EMAIL_FROM: sender, APP_ENV: "production" })).toBe("test_sender");
  });
});
