import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { createElement, type ComponentType, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/shared/auth";
import { addDays } from "@/shared/dates";
import { documentTotals } from "@/shared/money";
import type { Contact, ContactDetail, Deal } from "@/modules/crm/shared/schema";
import { answerByToken, markQuote, reviseQuote, sendQuote, updateQuote } from "@/modules/quotes/server/service";
import type { Quote, QuoteDetail, QuoteSendResult } from "@/modules/quotes/shared/schema";
import { serverModules } from "@/modules/server";
import type { ModuleContext } from "@/modules/types.server";
import { createModuleContext } from "@/worker/context";
import type { Env } from "@/worker/env";
import { Db } from "@/worker/lib/db";
import { createTestApp, json, raceBeforeWrite, type TestApp } from "./helpers";

let t: TestApp;
let owner: string;
let contact: Contact;

const line = { description: "Steel mesh 6 mm", quantity: 2.5, unitPriceCents: 1999, vatRateBps: 2100, discountBps: 1000 };
const form = (path: string) => t.request(path, { method: "POST", browser: true, body: new URLSearchParams(), headers: { "content-type": "application/x-www-form-urlencoded" } });

async function newDeal(title: string): Promise<Deal> {
  return json<Deal>(await t.request("/api/crm/deals", { method: "POST", cookie: owner, json: { contactId: contact.id, title, valueCents: 0 } }));
}

async function createQuote(body: Record<string, unknown> = {}): Promise<QuoteDetail> {
  const response = await t.request("/api/quotes", { method: "POST", cookie: owner, json: { contactId: contact.id, lines: [line], ...body } });
  expect(response.status).toBe(201);
  return json<QuoteDetail>(response);
}

async function send(id: string, message?: string): Promise<QuoteSendResult> {
  const response = await t.request(`/api/quotes/${id}/send`, { method: "POST", cookie: owner, json: message ? { message } : {} });
  expect(response.status).toBe(200);
  return json<QuoteSendResult>(response);
}

const pathOf = (url: string) => new URL(url).pathname;
const tokenOf = (url: string) => pathOf(url).split("/").pop()!;
const getQuote = async (id: string) => json<QuoteDetail>(await t.request(`/api/quotes/${id}`, { cookie: owner }));
const patch = (id: string, changes: Record<string, unknown>) => t.request(`/api/quotes/${id}`, { method: "PATCH", cookie: owner, json: changes });
const linkStatus = async (url: string) => (await t.request(pathOf(url))).status;
/** The quote's audit actions, oldest first. */
const auditOf = async (id: string) => (await t.db.prepare("SELECT action FROM audit_log WHERE entity_id = ? ORDER BY rowid").bind(id).all<{ action: string }>()).results.map((row) => row.action);
/** The status of every email about the quote, oldest first. */
const emailsOf = async (id: string) => (await t.db.prepare("SELECT status FROM email_log WHERE related_id = ? ORDER BY rowid").bind(id).all<{ status: string }>()).results.map((row) => row.status);

/** The signed-in owner, for calling a service directly. */
async function ownerContext(env: Partial<Env> = {}): Promise<ModuleContext> {
  const user = await t.db.prepare("SELECT id, email, name, role FROM users WHERE email = 'owner@example.com'").first<SessionUser>();
  return createModuleContext({ env: { ...t.env, ...env }, user: { ...user!, via: "session" }, modules: serverModules });
}

beforeAll(async () => {
  t = await createTestApp();
  owner = await t.signIn();
  await t.request("/api/settings/business", { method: "PUT", cookie: owner, json: { name: "Acme", email: "sales@acme.test", defaultVatRateBps: 2100 } });
  contact = await json<Contact>(await t.request("/api/crm/contacts", { method: "POST", cookie: owner, json: { name: "Baltic Build UAB", email: "orders@balticbuild.test", city: "Kaunas" } }));
});
afterAll(() => t.dispose());

describe("drafts", () => {
  it("prices lines on the server and ignores client totals", async () => {
    const quote = await createQuote({
      lines: [line, { description: "Delivery", quantity: 1, unitPriceCents: 5000 }],
      subtotalCents: 1,
      vatCents: 1,
      totalCents: 999_999,
    });
    // 2.5 × 19.99 − 10% = 44.98; + 50.00 delivery (default 21% VAT) = 94.98 net; VAT 19.95.
    expect(quote).toMatchObject({ status: "draft", subtotalCents: 9498, vatCents: 1995, totalCents: 11493, currency: "EUR", contactName: "Baltic Build UAB" });
    expect(quote.lines.map((l) => [l.subtotalCents, l.vatRateBps, l.position])).toEqual([
      [4498, 2100, 1],
      [5000, 2100, 2],
    ]);
    expect(quote.number).toMatch(/^Q-\d{4}-0001$/u);
    expect(quote.validUntil).toBe(addDays(quote.issueDate, 30));
    const stored = await t.db.prepare("SELECT total_cents FROM quotes WHERE id = ?").bind(quote.id).first<{ total_cents: number }>();
    expect(stored?.total_cents).toBe(11493);
  });

  it("numbers quotes sequentially", async () => {
    const a = await createQuote();
    const b = await createQuote();
    const seq = (n: string) => Number(n.split("-").pop());
    expect(seq(b.number)).toBe(seq(a.number) + 1);
  });

  it("returns field issues for invalid lines and contacts", async () => {
    const bad = await t.request("/api/quotes", { method: "POST", cookie: owner, json: { contactId: contact.id, lines: [{ description: "", quantity: 0, unitPriceCents: -1 }] } });
    expect(bad.status).toBe(422);
    const issues = (await json<{ error: { issues: Record<string, string> } }>(bad)).error.issues;
    expect(Object.keys(issues)).toEqual(expect.arrayContaining(["lines.0.description", "lines.0.quantity", "lines.0.unitPriceCents"]));

    const empty = await json<{ error: { issues: Record<string, string> } }>(await t.request("/api/quotes", { method: "POST", cookie: owner, json: { contactId: contact.id, lines: [] } }));
    expect(empty.error.issues.lines).toBeDefined();

    const unknown = await t.request("/api/quotes", { method: "POST", cookie: owner, json: { contactId: "ct_missing", lines: [line] } });
    expect(unknown.status).toBe(422);
    expect((await json<{ error: { issues: Record<string, string> } }>(unknown)).error.issues.contactId).toBeDefined();

    const dates = await t.request("/api/quotes", { method: "POST", cookie: owner, json: { contactId: contact.id, issueDate: "2026-05-10", validUntil: "2026-05-01", lines: [line] } });
    expect((await json<{ error: { issues: Record<string, string> } }>(dates)).error.issues.validUntil).toBeDefined();
  });

  it("says in plain words which number of a line is out of range", async () => {
    const issuesFor = async (patch: Record<string, unknown>) => {
      const response = await t.request("/api/quotes", { method: "POST", cookie: owner, json: { contactId: contact.id, lines: [{ ...line, ...patch }] } });
      expect(response.status).toBe(422);
      return (await json<{ error: { issues: Record<string, string> } }>(response)).error.issues;
    };
    expect(await issuesFor({ quantity: -1, unitPriceCents: -1, vatRateBps: -1, discountBps: -1, unit: "" })).toEqual({
      "lines.0.quantity": "Quantity must be more than 0.",
      "lines.0.unitPriceCents": "Price cannot be negative.",
      "lines.0.vatRateBps": "VAT cannot be negative.",
      "lines.0.discountBps": "Discount cannot be negative.",
      "lines.0.unit": "Enter a unit.",
    });
    expect(await issuesFor({ quantity: 1_000_001 })).toEqual({ "lines.0.quantity": "Quantity cannot exceed 1,000,000." });
    expect(await issuesFor({ unitPriceCents: 1_000_000_001, vatRateBps: 10_001, discountBps: 10_001, unit: "x".repeat(21) })).toEqual({
      "lines.0.unitPriceCents": "Price cannot exceed 10,000,000.00.",
      "lines.0.vatRateBps": "VAT cannot exceed 100%.",
      "lines.0.discountBps": "Discount cannot exceed 100%.",
      "lines.0.unit": "Keep the unit to 20 characters.",
    });
  });

  it("refuses unknown products on their line and uses no number for them", async () => {
    const product = await json<{ id: string }>(await t.request("/api/catalog/products", { method: "POST", cookie: owner, json: { sku: "MESH-6", name: "Steel mesh 6 mm" } }));
    const counter = async () => (await t.db.prepare("SELECT value FROM sequences WHERE name LIKE 'Q-%'").first<{ value: number }>())?.value;
    const before = await counter();

    const created = await t.request("/api/quotes", { method: "POST", cookie: owner, json: { contactId: contact.id, lines: [{ ...line, productId: product.id }, { ...line, productId: "prd_missing" }] } });
    expect(created.status).toBe(422);
    expect((await json<{ error: unknown }>(created)).error).toMatchObject({ message: expect.stringMatching(/^Line 2: this product does not exist\./u), issues: { "lines.1.productId": "This product does not exist." } });
    expect(await counter()).toBe(before);

    const quote = await createQuote({ lines: [{ ...line, productId: product.id }] });
    expect(quote.lines[0].productId).toBe(product.id);
    const edited = await patch(quote.id, { notes: "Changed", lines: [{ ...line, productId: "" }] });
    expect(edited.status).toBe(422);
    expect((await json<{ error: { issues: Record<string, string> } }>(edited)).error.issues).toEqual({ "lines.0.productId": "This product does not exist." });
    expect(await getQuote(quote.id)).toEqual(quote);

    // D1 binds at most 100 parameters, and a quote can point to more products than that.
    const many = await t.request("/api/quotes", { method: "POST", cookie: owner, json: { contactId: contact.id, lines: Array.from({ length: 120 }, (_, index) => ({ ...line, productId: `prd_missing_${index}` })) } });
    expect(many.status).toBe(422);
    expect(Object.keys((await json<{ error: { issues: Record<string, string> } }>(many)).error.issues)).toHaveLength(120);
  });

  it("edits and deletes drafts only", async () => {
    const quote = await createQuote();
    const edited = await t.request(`/api/quotes/${quote.id}`, { method: "PATCH", cookie: owner, json: { notes: "Delivery in 2 weeks", lines: [{ ...line, quantity: 10, discountBps: 0 }], totalCents: 1 } });
    expect(edited.status).toBe(200);
    expect(await json<QuoteDetail>(edited)).toMatchObject({ notes: "Delivery in 2 weeks", subtotalCents: 19990, vatCents: 4198, totalCents: 24188 });

    await send(quote.id);
    expect((await t.request(`/api/quotes/${quote.id}`, { method: "PATCH", cookie: owner, json: { notes: "x" } })).status).toBe(409);
    expect((await t.request(`/api/quotes/${quote.id}`, { method: "DELETE", cookie: owner })).status).toBe(409);

    const revised = await json<QuoteDetail>(await t.request(`/api/quotes/${quote.id}/revise`, { method: "POST", cookie: owner }));
    expect(revised.status).toBe("draft");
    expect((await t.request(`/api/quotes/${quote.id}`, { method: "DELETE", cookie: owner })).status).toBe(200);
    expect((await t.request(`/api/quotes/${quote.id}`, { cookie: owner })).status).toBe(404);
  });

  it("duplicates a quote as a new draft", async () => {
    const source = await createQuote({ notes: "Original", terms: "50% upfront" });
    const copy = await json<QuoteDetail>(await t.request(`/api/quotes/${source.id}/duplicate`, { method: "POST", cookie: owner }));
    expect(copy.id).not.toBe(source.id);
    expect(copy.number).not.toBe(source.number);
    expect(copy).toMatchObject({ status: "draft", notes: "Original", terms: "50% upfront", totalCents: source.totalCents });
  });
});

describe("sending and the customer link", () => {
  it("emails the customer, and the link stops working after a revision", async () => {
    const quote = await createQuote();
    const sent = await send(quote.id, "Hi! Here is the price we discussed.");
    expect(sent.quote.status).toBe("sent");
    expect(sent.publicUrl).toMatch(/^http:\/\/localhost\/q\/[A-Za-z0-9_-]{40,}$/u);

    const emails = await t.db.prepare("SELECT to_address, template, related_id FROM email_log WHERE template = 'quotes.sent' AND related_id = ?").bind(quote.id).all();
    expect(emails.results).toEqual([{ to_address: "orders@balticbuild.test", template: "quotes.sent", related_id: quote.id }]);
    const stored = await t.db.prepare("SELECT public_token_hash FROM quotes WHERE id = ?").bind(quote.id).first<{ public_token_hash: string }>();
    expect(stored?.public_token_hash).toMatch(/^[0-9a-f]{64}$/u);
    expect(stored?.public_token_hash).not.toContain(tokenOf(sent.publicUrl));

    const page = await t.request(pathOf(sent.publicUrl));
    expect(page.status).toBe(200);
    expect(page.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const html = await page.text();
    expect(html).toContain(quote.number);
    expect(html).toContain(`action="/api/public/quotes/${tokenOf(sent.publicUrl)}/accept"`);

    const markdown = await t.request(pathOf(sent.publicUrl), { headers: { accept: "text/markdown" } });
    expect(await markdown.text()).toContain(`# Quote ${quote.number}`);

    await t.request(`/api/quotes/${quote.id}/revise`, { method: "POST", cookie: owner });
    const old = await t.request(pathOf(sent.publicUrl));
    expect(old.status).toBe(404);
    expect(old.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    const again = await send(quote.id);
    expect(again.publicUrl).not.toBe(sent.publicUrl);
    expect((await t.request(pathOf(again.publicUrl))).status).toBe(200);
  });

  it("still returns a working link when the email cannot be sent", async () => {
    const quote = await createQuote();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", async () => Response.json({ message: "The domain is not verified." }, { status: 403 }));
    t.env.RESEND_API_KEY = "re_test";
    try {
      const sent = await send(quote.id, "Hello");
      expect(sent.email.status).toBe("failed");
      expect(sent.quote.status).toBe("sent");
      expect((await t.request(pathOf(sent.publicUrl))).status).toBe(200);
    } finally {
      delete t.env.RESEND_API_KEY;
      vi.unstubAllGlobals();
      error.mockRestore();
    }
  });

  it("refuses to send without a customer email", async () => {
    const noEmail = await json<Contact>(await t.request("/api/crm/contacts", { method: "POST", cookie: owner, json: { name: "Walk-in customer" } }));
    const quote = await createQuote({ contactId: noEmail.id });
    const response = await t.request(`/api/quotes/${quote.id}/send`, { method: "POST", cookie: owner });
    expect(response.status).toBe(422);
    expect((await getQuote(quote.id)).status).toBe("draft");
  });

  it("returns 404 for unknown links", async () => {
    const unknown = "A".repeat(43);
    const page = await t.request(`/q/${unknown}`);
    expect(page.status).toBe(404);
    expect(page.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect((await t.request("/q/short")).status).toBe(404);
    expect((await t.request(`/api/public/quotes/${unknown}/accept`, { method: "POST", json: {} })).status).toBe(404);
  });
});

const CHANGED = "This quote changed in the meantime. Check the current version, then try again.";

describe("edits and sends at the same moment", () => {
  /** Returns the quote to draft, makes it 1000 times bigger and sends it again. */
  async function replaceVersion(id: string): Promise<string> {
    await t.request(`/api/quotes/${id}/revise`, { method: "POST", cookie: owner });
    await patch(id, { lines: [{ ...line, quantity: 5000 }] });
    return (await send(id)).publicUrl;
  }

  it("leaves a quote alone that was sent while an edit was being saved", async () => {
    const quote = await createQuote();
    let link = "";
    const ctx = raceBeforeWrite(await ownerContext(), async () => void (link = (await send(quote.id)).publicUrl));
    await expect(updateQuote(ctx, quote.id, { notes: "Too late", lines: [{ ...line, quantity: 5000 }] })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Only draft quotes can be edited.") });

    const stored = await getQuote(quote.id);
    expect(stored).toMatchObject({ status: "sent", notes: "", totalCents: quote.totalCents });
    expect(stored.lines).toEqual(quote.lines);
    expect(await auditOf(quote.id)).toEqual(["quote.created", "quote.sent"]);
    expect(await linkStatus(link)).toBe(200);
  });

  it("keeps the first of two edits whole and refuses the second", async () => {
    const quote = await createQuote();
    const ctx = raceBeforeWrite(await ownerContext(), () => patch(quote.id, { lines: [{ ...line, quantity: 10 }] }));
    await expect(updateQuote(ctx, quote.id, { notes: "Second", lines: [line, line] })).rejects.toMatchObject({ status: 409, message: CHANGED });

    const stored = await getQuote(quote.id);
    expect(stored).toMatchObject({ status: "draft", notes: "", subtotalCents: documentTotals(stored.lines).subtotalCents });
    expect(stored.lines.map((item) => item.quantity)).toEqual([10]);
  });

  it("does not send a version that an edit has just replaced", async () => {
    const quote = await createQuote();
    const ctx = raceBeforeWrite(await ownerContext(), () => patch(quote.id, { lines: [{ ...line, quantity: 10 }] }));
    await expect(sendQuote(ctx, quote.id)).rejects.toMatchObject({ status: 409 });
    expect(await getQuote(quote.id)).toMatchObject({ status: "draft", sentAt: null });
    expect(await emailsOf(quote.id)).toEqual([]);
  });

  it("sends one email when two sends cross, and its link works", async () => {
    const quote = await createQuote();
    let link = "";
    const ctx = raceBeforeWrite(await ownerContext(), async () => void (link = (await send(quote.id)).publicUrl));
    await expect(sendQuote(ctx, quote.id)).rejects.toMatchObject({ status: 409 });
    expect(await emailsOf(quote.id)).toHaveLength(1);
    expect(await linkStatus(link)).toBe(200);
  });

  it("reports the version it sent when the quote is sent again while its email is on the way", async () => {
    const quote = await createQuote();
    const ctx = await ownerContext();
    let newer = "";
    const sent = await sendQuote({ ...ctx, sendEmail: async (email) => ((newer = (await send(quote.id)).publicUrl), ctx.sendEmail(email)) }, quote.id);
    expect(await linkStatus(newer)).toBe(200);
    expect(await linkStatus(sent.publicUrl)).toBe(404);
    // The quote page compares the two to see that its link no longer works.
    expect(sent.quote.sentAt).not.toBe((await getQuote(quote.id)).sentAt);
  });

  it("does not record a customer's answer to a version that was replaced meanwhile", async () => {
    const deal = await newDeal("Gate posts");
    const quote = await createQuote({ dealId: deal.id });
    const { publicUrl } = await send(quote.id);
    let newer = "";
    const customer = createModuleContext({ env: t.env, user: null, modules: serverModules });
    const beforeTheWrite = raceBeforeWrite(customer, async () => void (newer = await replaceVersion(quote.id)));
    await expect(answerByToken(beforeTheWrite, tokenOf(publicUrl), "accepted")).rejects.toMatchObject({ status: 404 });

    // The same between finding the quote by its link and reading it.
    const db = new Db(t.db);
    const findId = db.value.bind(db);
    db.value = async (...args) => {
      const id = await findId(...args);
      db.value = findId;
      newer = await replaceVersion(quote.id);
      return id as never;
    };
    await expect(answerByToken({ ...customer, db }, tokenOf(newer), "accepted")).rejects.toMatchObject({ status: 404 });

    expect(await getQuote(quote.id)).toMatchObject({ status: "sent", respondedAt: null });
    expect(await linkStatus(newer)).toBe(200);
    expect(await auditOf(quote.id)).not.toContain("quote.accepted");
    expect((await json<Deal>(await t.request(`/api/crm/deals/${deal.id}`, { cookie: owner }))).stage).toBe("proposal");
  });

  it("counts the same answer given twice at once as one", async () => {
    const quote = await createQuote();
    const token = tokenOf((await send(quote.id)).publicUrl);
    const customer = createModuleContext({ env: t.env, user: null, modules: serverModules });
    const answer = await answerByToken(raceBeforeWrite(customer, () => t.request(`/api/public/quotes/${token}/decline`, { method: "POST", json: {} })), token, "declined");
    expect(answer).toMatchObject({ outcome: "unchanged", quote: { status: "declined" } });
    expect((await auditOf(quote.id)).filter((action) => action === "quote.declined")).toHaveLength(1);
  });

  it("does not take back a link that was sent while a revision was being saved", async () => {
    const quote = await createQuote();
    await send(quote.id);
    let link = "";
    const ctx = raceBeforeWrite(await ownerContext(), async () => void (link = (await send(quote.id)).publicUrl));
    await expect(reviseQuote(ctx, quote.id)).rejects.toMatchObject({ status: 409, message: CHANGED });
    expect(await linkStatus(link)).toBe(200);
  });

  it("refuses to edit, send or mark a version that is no longer the one on screen", async () => {
    const seen = await createQuote();
    const current = await json<QuoteDetail>(await patch(seen.id, { lines: [{ ...line, quantity: 5000 }] }));
    const post = (action: string, body: object) => t.request(`/api/quotes/${seen.id}/${action}`, { method: "POST", cookie: owner, json: body });
    for (const response of [await patch(seen.id, { notes: "Stale", updatedAt: seen.updatedAt }), await post("send", { updatedAt: seen.updatedAt }), await post("mark", { status: "accepted", updatedAt: seen.updatedAt })]) {
      expect(response.status).toBe(409);
      expect((await json<{ error: { message: string } }>(response)).error.message).toBe(CHANGED);
    }
    expect(await getQuote(seen.id)).toEqual(current);

    const edited = await json<QuoteDetail>(await patch(seen.id, { notes: "Fresh", updatedAt: current.updatedAt }));
    const sent = await json<QuoteSendResult>(await post("send", { updatedAt: edited.updatedAt }));
    expect(sent.quote).toEqual(await getQuote(seen.id));
    expect((await post("mark", { status: "accepted", updatedAt: sent.quote.updatedAt })).status).toBe(200);
  });

  it("does not mark a version that an edit has just replaced", async () => {
    const quote = await createQuote();
    const ctx = raceBeforeWrite(await ownerContext(), () => patch(quote.id, { lines: [{ ...line, quantity: 10 }] }));
    await expect(markQuote(ctx, quote.id, { status: "accepted" })).rejects.toMatchObject({ status: 409, message: CHANGED });
    expect(await getQuote(quote.id)).toMatchObject({ status: "draft", respondedAt: null });
  });
});

describe("a send whose email does not go out", () => {
  const capReason = "You have sent a lot of email in the last hour.";

  /** Counts as if the owner had sent this many emails in the current hour, or in an earlier one. The cap is 100. */
  async function setEmailsSent(count: number, hoursAgo = 0): Promise<void> {
    await t.db
      .prepare(
        `INSERT INTO rate_limits (key, window_start, count) SELECT 'email:user:' || id, ?, ? FROM users WHERE email = 'owner@example.com'
         ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count`,
      )
      .bind((Math.floor(Date.now() / 3_600_000) - hoursAgo) * 3600, count)
      .run();
  }

  /** Answers the calls to Resend in turn, so nothing is really sent. */
  function fakeResend(...answers: Array<() => Response>): void {
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => (String(input).startsWith("https://api.resend.com/") ? answers.shift()!() : real(input, init)));
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    await setEmailsSent(0);
  });

  it("refuses at the hourly cap before anything changes, and sends again in the next hour", async () => {
    const draft = await createQuote();
    const quote = await createQuote();
    const first = await send(quote.id);
    await setEmailsSent(100);

    for (const id of [draft.id, quote.id]) {
      const response = await t.request(`/api/quotes/${id}/send`, { method: "POST", cookie: owner, json: {} });
      expect(response.status).toBe(429);
      expect((await json<{ error: { message: string } }>(response)).error.message).toBe(`${capReason} Nothing was sent or changed. Try again later.`);
    }
    expect(await getQuote(draft.id)).toEqual(draft);
    expect(await getQuote(quote.id)).toEqual(first.quote);
    expect(await linkStatus(first.publicUrl)).toBe(200);
    expect(await auditOf(quote.id)).toEqual(["quote.created", "quote.sent"]);

    await setEmailsSent(100, 1);
    expect((await send(draft.id)).quote.status).toBe("sent");
  });

  it("is still a send with a link, an event and a reason when the cap is reached on the way", async () => {
    const deal = await newDeal("Fence panels");
    const quote = await createQuote({ dealId: deal.id });
    const sent = await sendQuote(raceBeforeWrite(await ownerContext(), () => setEmailsSent(100)), quote.id);

    expect(sent.email).toEqual({ status: "failed", reason: capReason });
    expect(sent.summary).toBe(`Quote ${quote.number} is marked sent, but the email to orders@balticbuild.test was not sent. ${capReason}`);
    expect(sent.quote.status).toBe("sent");
    expect(await linkStatus(sent.publicUrl)).toBe(200);
    expect(await auditOf(quote.id)).toEqual(["quote.created", "quote.sent", "quote.email_failed"]);
    expect((await json<Deal>(await t.request(`/api/crm/deals/${deal.id}`, { cookie: owner }))).stage).toBe("proposal");
  });

  it("gives the email service's own reason", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fakeResend(
      () => Response.json({ message: "The acme.test domain is not verified." }, { status: 403 }),
      () => {
        throw new TypeError("fetch failed");
      },
      () => Response.json({ id: "re_1" }),
    );
    const quote = await createQuote();
    const ctx = await ownerContext({ RESEND_API_KEY: "test-key" });

    const refused = await sendQuote(ctx, quote.id);
    expect(refused.email).toEqual({ status: "failed", reason: "The email service refused it (403 The acme.test domain is not verified.)." });
    expect(await linkStatus(refused.publicUrl)).toBe(200);
    expect((await sendQuote(ctx, quote.id)).email).toEqual({ status: "failed", reason: "The email service could not be reached." });

    const sent = await sendQuote(ctx, quote.id);
    expect(sent.email).toEqual({ status: "sent" });
    expect(sent.summary).toBe(`Quote ${quote.number} sent to orders@balticbuild.test`);
    expect(await emailsOf(quote.id)).toEqual(["failed", "failed", "sent"]);
    expect(await auditOf(quote.id)).toEqual(["quote.created", "quote.sent", "quote.email_failed", "quote.sent", "quote.email_failed", "quote.sent"]);
  });

  it("does not report an email that went out as failed when only its log entry is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fakeResend(() => Response.json({ id: "re_1" }));
    const quote = await createQuote();
    await t.db.prepare("CREATE TRIGGER no_email_log BEFORE INSERT ON email_log BEGIN SELECT RAISE(ABORT, 'no email log'); END").run();
    const sent = await sendQuote(await ownerContext({ RESEND_API_KEY: "test-key" }), quote.id).finally(() => t.db.prepare("DROP TRIGGER no_email_log").run());
    expect(sent.email).toEqual({ status: "sent" });
    expect(await emailsOf(quote.id)).toEqual([]);
    expect(await auditOf(quote.id)).toEqual(["quote.created", "quote.sent"]);
  });

  it("says that a demo never sends email", async () => {
    fakeResend();
    const quote = await createQuote();
    const sent = await sendQuote(await ownerContext({ APP_ENV: "demo", DEMO_MODE: "1", RESEND_API_KEY: "test-key" }), quote.id);
    expect(sent.email).toEqual({ status: "logged", reason: "This demo never sends email." });
  });

  it("saves the send and its audit entry together, and keeps the link when a later entry fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const quote = await createQuote();
    const first = await send(quote.id);
    const withoutAudit = async <T>(action: string, run: () => Promise<T>) => {
      await t.db.prepare(`CREATE TRIGGER no_audit BEFORE INSERT ON audit_log WHEN NEW.action = '${action}' BEGIN SELECT RAISE(ABORT, 'no audit'); END`).run();
      return run().finally(() => t.db.prepare("DROP TRIGGER no_audit").run());
    };

    await expect(withoutAudit("quote.sent", async () => sendQuote(await ownerContext(), quote.id))).rejects.toThrow("no audit");
    expect(await getQuote(quote.id)).toEqual(first.quote);
    expect(await linkStatus(first.publicUrl)).toBe(200);

    const sent = await withoutAudit("quote.email_failed", async () => sendQuote(raceBeforeWrite(await ownerContext(), () => setEmailsSent(100)), quote.id));
    expect(sent.email.status).toBe("failed");
    expect(await linkStatus(sent.publicUrl)).toBe(200);
  });

  it("changes nothing when the email cannot be written", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const quote = await createQuote();
    const first = await send(quote.id);
    const setCurrency = (currency: string) => t.db.prepare("UPDATE quotes SET currency = ? WHERE id = ?").bind(currency, quote.id).run();
    await setCurrency("not a currency");
    expect((await t.request(`/api/quotes/${quote.id}/send`, { method: "POST", cookie: owner, json: {} })).status).toBe(500);
    await setCurrency("EUR");
    expect(await getQuote(quote.id)).toEqual(first.quote);
    expect(await linkStatus(first.publicUrl)).toBe(200);
  });

  it("tells agents in words", async () => {
    const token = await t.createToken(owner);
    const quote = await createQuote();
    const callSend = async () =>
      (
        await json<{ result: { structuredContent?: QuoteSendResult; content: Array<{ text: string }>; isError?: boolean } }>(
          await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "quotes_send", arguments: { quoteId: quote.id } } } }),
        )
      ).result;

    const sent = await callSend();
    expect(sent.structuredContent).toMatchObject({
      email: { status: "logged", reason: "Email delivery is not set up." },
      summary: `Quote ${quote.number} is marked sent, but the email to orders@balticbuild.test was not sent. Email delivery is not set up.`,
    });
    expect(await linkStatus(sent.structuredContent!.publicUrl)).toBe(200);

    await setEmailsSent(100);
    const refused = await callSend();
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain("Nothing was sent or changed.");
    expect(await linkStatus(sent.structuredContent!.publicUrl)).toBe(200);
  });
});

// Loaded through a glob: browser code is not part of the tests' TypeScript project.
const { quoteKeys, useQuote, useSendQuote } = Object.values(
  import.meta.glob<{
    quoteKeys: { detail: (id: string) => readonly string[] };
    useQuote: (id: string) => { refetch: () => Promise<unknown> };
    useSendQuote: (id: string, onSent: (result: QuoteSendResult) => void) => { mutateAsync: (input: { message?: string }) => Promise<QuoteSendResult> };
  }>("/src/modules/quotes/client/api.ts", { eager: true }),
)[0]!;
const { default: QuoteDetailPage } = Object.values(import.meta.glob<{ default: ComponentType }>("/src/modules/quotes/client/QuoteDetailPage.tsx", { eager: true }))[0]!;

describe("sending from the dashboard", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Nothing is mounted here, as when a refetch replaced the Send dialog and the one-time link was lost with it.
  it("hands over the customer link with no component left listening, before any refetch", async () => {
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => t.request(path, { ...init, cookie: owner }));
    const draft = await createQuote();
    const client = new QueryClient();
    client.setQueryData(quoteKeys.detail(draft.id), draft);
    const stopWatching = new QueryObserver(client, { queryKey: ["crm"], queryFn: () => new Promise<never>(() => undefined) }).subscribe(() => undefined);

    const onSent = vi.fn<(result: QuoteSendResult) => void>();
    let send: ReturnType<typeof useSendQuote> | undefined;
    const Page = ({ onReady }: { onReady: (value: typeof send) => void }) => (onReady(useSendQuote(draft.id, onSent)), null);
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Page, { onReady: (value) => (send = value) })));
    await send!.mutateAsync({ message: "Hello" });
    stopWatching();

    expect(onSent).toHaveBeenCalledTimes(1);
    const [{ publicUrl, email }] = onSent.mock.calls[0];
    expect(email.status).toBe("logged");
    expect((await t.request(pathOf(publicUrl))).status).toBe(200);
    expect(client.getQueryData<QuoteDetail>(quoteKeys.detail(draft.id))?.status).toBe("sent");
  });

  it("keeps the page when a refresh fails, but not when the quote was deleted", async () => {
    const draft = await createQuote();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(quoteKeys.detail(draft.id), draft);
    const render = (element: ReactElement) => renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
    const route = createElement(Route, { path: "/app/quotes/:id", element: createElement(QuoteDetailPage) });
    const page = () => render(createElement(MemoryRouter, { initialEntries: [`/app/quotes/${draft.id}`] }, createElement(Routes, null, route)));
    let quote: ReturnType<typeof useQuote> | undefined;
    const Page = ({ onReady }: { onReady: (value: typeof quote) => void }) => (onReady(useQuote(draft.id)), null);
    render(createElement(Page, { onReady: (value) => (quote = value) }));

    vi.stubGlobal("fetch", async () => Response.json({ error: { code: "internal", message: "Something went wrong." } }, { status: 500 }));
    await quote!.refetch();
    expect(page()).toContain(`Quote ${draft.number}`);

    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => t.request(path, { ...init, cookie: owner }));
    expect((await t.request(`/api/quotes/${draft.id}`, { method: "DELETE", cookie: owner })).status).toBe(200);
    await quote!.refetch();
    expect(page()).not.toContain(draft.number);
    expect(page()).toContain("Quote was not found.");
  });
});

describe("customer answers", () => {
  it("accepts through the HTML form, wins the deal and notifies the business", async () => {
    const deal = await newDeal("Warehouse racks");
    const quote = await createQuote({ dealId: deal.id });
    const { publicUrl } = await send(quote.id);
    expect((await json<Deal>(await t.request(`/api/crm/deals/${deal.id}`, { cookie: owner }))).stage).toBe("proposal");

    const token = tokenOf(publicUrl);
    const response = await form(`/api/public/quotes/${token}/accept`);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/q/${token}?done=accepted`);
    await t.settle();

    const accepted = await getQuote(quote.id);
    expect(accepted.status).toBe("accepted");
    expect(accepted.respondedAt).not.toBeNull();
    const wonDeal = await json<Deal>(await t.request(`/api/crm/deals/${deal.id}`, { cookie: owner }));
    expect(wonDeal).toMatchObject({ stage: "won", valueCents: quote.totalCents });
    const timeline = await json<ContactDetail>(await t.request(`/api/crm/contacts/${contact.id}`, { cookie: owner }));
    expect(timeline.activities.map((a) => a.body)).toEqual(expect.arrayContaining([expect.stringContaining(`Quote ${quote.number} accepted`), `Quote ${quote.number} sent.`]));

    const notice = await t.db.prepare("SELECT to_address FROM email_log WHERE template = 'quotes.accepted' AND related_id = ?").bind(quote.id).all();
    expect(notice.results).toEqual([{ to_address: "sales@acme.test" }]);

    const page = await (await t.request(`/q/${token}?done=accepted`)).text();
    expect(page).toContain("Thank you. You accepted this quote.");
    expect(page).not.toContain("/accept\"");

    // Accepted quotes are locked.
    expect((await t.request(`/api/quotes/${quote.id}/revise`, { method: "POST", cookie: owner })).status).toBe(409);
  });

  it("accepts JSON from agents and is idempotent", async () => {
    const deal = await newDeal("Gate");
    const quote = await createQuote({ dealId: deal.id });
    const token = tokenOf((await send(quote.id)).publicUrl);
    const first = await t.request(`/api/public/quotes/${token}/accept`, { method: "POST", json: {} });
    expect(first.status).toBe(200);
    expect(await json(first)).toMatchObject({ ok: true, status: "accepted", number: quote.number });
    expect((await t.request(`/api/public/quotes/${token}/accept`, { method: "POST", json: {} })).status).toBe(200);
    expect((await t.request(`/api/public/quotes/${token}/decline`, { method: "POST", json: {} })).status).toBe(409);
    expect((await json<Deal>(await t.request(`/api/crm/deals/${deal.id}`, { cookie: owner }))).stage).toBe("won");
  });

  it("declines", async () => {
    const quote = await createQuote();
    const token = tokenOf((await send(quote.id)).publicUrl);
    const response = await form(`/api/public/quotes/${token}/decline`);
    expect(response.headers.get("location")).toBe(`/q/${token}?done=declined`);
    expect((await getQuote(quote.id)).status).toBe("declined");
    const timeline = await json<ContactDetail>(await t.request(`/api/crm/contacts/${contact.id}`, { cookie: owner }));
    expect(timeline.activities.map((a) => a.body)).toContain(`Quote ${quote.number} declined.`);
  });

  it("reports expired quotes and blocks acceptance", async () => {
    const quote = await createQuote();
    const token = tokenOf((await send(quote.id)).publicUrl);
    await t.db.prepare("UPDATE quotes SET valid_until = '2020-01-31' WHERE id = ?").bind(quote.id).run();

    expect((await getQuote(quote.id)).status).toBe("expired");
    const expired = await json<{ items: Quote[] }>(await t.request("/api/quotes?status=expired", { cookie: owner }));
    expect(expired.items.map((q) => q.id)).toContain(quote.id);
    const sent = await json<{ items: Quote[] }>(await t.request("/api/quotes?status=sent", { cookie: owner }));
    expect(sent.items.map((q) => q.id)).not.toContain(quote.id);

    expect((await t.request(`/api/public/quotes/${token}/accept`, { method: "POST", json: {} })).status).toBe(409);
    const viaForm = await form(`/api/public/quotes/${token}/accept`);
    expect(viaForm.headers.get("location")).toBe(`/q/${token}?error=closed`);
    expect(await (await t.request(`/q/${token}`)).text()).toContain("This quote expired on");
    expect((await t.request(`/api/quotes/${quote.id}/send`, { method: "POST", cookie: owner })).status).toBe(422);
    expect((await getQuote(quote.id)).status).toBe("expired");
  });

  it("lets staff record an answer given by phone", async () => {
    const quote = await createQuote();
    await send(quote.id);
    const marked = await json<QuoteDetail>(await t.request(`/api/quotes/${quote.id}/mark`, { method: "POST", cookie: owner, json: { status: "declined" } }));
    expect(marked.status).toBe("declined");
    expect((await t.request(`/api/quotes/${quote.id}/mark`, { method: "POST", cookie: owner, json: { status: "accepted" } })).status).toBe(409);
  });
});

describe("lists, search, metrics and agents", () => {
  it("filters, searches and paginates", async () => {
    const drafts = await json<{ items: Quote[]; total: number }>(await t.request("/api/quotes?status=draft&limit=2", { cookie: owner }));
    expect(drafts.items).toHaveLength(2);
    expect(drafts.total).toBeGreaterThan(2);
    expect(drafts.items.every((q) => q.status === "draft")).toBe(true);

    const byName = await json<{ total: number }>(await t.request("/api/quotes?q=baltic", { cookie: owner }));
    const all = await json<{ total: number }>(await t.request("/api/quotes", { cookie: owner }));
    expect(byName.total).toBe(all.total - 1); // the walk-in customer's draft
    const search = await json<{ items: Array<{ module: string; href: string }> }>(await t.request("/api/search?q=Q-", { cookie: owner }));
    expect(search.items.find((item) => item.module === "quotes")?.href).toMatch(/^\/app\/quotes\/qt_/u);
  });

  it("exposes metrics", async () => {
    const metrics = await json<{ items: Array<{ key: string; value: number; hint?: string }> }>(await t.request("/api/metrics?keys=quotes.open_value,quotes.acceptance_rate_90d", { cookie: owner }));
    const open = metrics.items.find((m) => m.key === "quotes.open_value");
    const rate = metrics.items.find((m) => m.key === "quotes.acceptance_rate_90d");
    expect(open?.value).toBeGreaterThan(0);
    expect(open?.hint).toMatch(/awaiting answer$/u);
    // 2 accepted, 2 declined (one online, one by phone).
    expect(rate?.value).toBeCloseTo(0.5);
  });

  it("offers MCP tools that create and read quotes", async () => {
    const token = await t.createToken(owner);
    const rpc = async (method: string, params: Record<string, unknown> = {}) =>
      json<{ result: { tools?: Array<{ name: string }>; structuredContent?: QuoteDetail; isError?: boolean } }>(await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method, params } }));

    const names = (await rpc("tools/list")).result.tools!.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["quotes_list", "quotes_get", "quotes_create", "quotes_update_draft", "quotes_send", "quotes_mark"]));

    const created = await rpc("tools/call", { name: "quotes_create", arguments: { contactId: contact.id, lines: [{ description: "Consulting", quantity: 2, unitPriceCents: 10000 }] } });
    expect(created.result.isError).toBeUndefined();
    expect(created.result.structuredContent).toMatchObject({ status: "draft", subtotalCents: 20000, vatCents: 4200, totalCents: 24200 });
    const updated = await rpc("tools/call", { name: "quotes_update_draft", arguments: { quoteId: created.result.structuredContent!.id, changes: { terms: "Net 14" } } });
    expect(updated.result.structuredContent?.terms).toBe("Net 14");
  });
});

describe("demo seed", () => {
  it("stores totals that match the lines and continues numbering", async () => {
    const seeded = await createTestApp();
    try {
      const statements = ["01_core.sql", "02_crm.sql", "04_quotes.sql"].flatMap((file) =>
        readFileSync(join(process.cwd(), "seed", file), "utf8")
          .split("\n")
          .filter((row) => !row.trim().startsWith("--"))
          .join("\n")
          .split(/;\s*(?:\n|$)/u)
          .map((sql) => sql.trim())
          .filter(Boolean),
      );
      await seeded.db.batch(statements.map((sql) => seeded.db.prepare(sql)));
      const cookie = await seeded.signIn();

      const list = await json<{ items: Quote[] }>(await seeded.request("/api/quotes", { cookie }));
      expect(list.items.map((q) => [q.id, q.status]).sort()).toEqual([
        ["qt_demo_1", "sent"],
        ["qt_demo_2", "accepted"],
        ["qt_demo_3", "draft"],
      ]);
      for (const { id } of list.items) {
        const quote = await json<QuoteDetail>(await seeded.request(`/api/quotes/${id}`, { cookie }));
        const totals = documentTotals(quote.lines);
        expect([quote.subtotalCents, quote.vatCents, quote.totalCents], quote.number).toEqual([totals.subtotalCents, totals.vatCents, totals.totalCents]);
        for (const line of quote.lines) expect(line.subtotalCents).toBe(documentTotals([line]).subtotalCents);
      }

      const next = await json<QuoteDetail>(await seeded.request("/api/quotes", { method: "POST", cookie, json: { contactId: "ct_demo_ona", lines: [line] } }));
      expect(next.number).toMatch(/-0004$/u);
    } finally {
      await seeded.dispose();
    }
  });
});
