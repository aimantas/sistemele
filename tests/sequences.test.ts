import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { config } from "../sistemele.config";
import { createTestApp, json, type TestApp } from "./helpers";
import { todayDate } from "@/shared/dates";

let t: TestApp;
let owner: string;
let contactId: string;
const year = todayDate(config.timezone).slice(0, 4);
const lines = [{ description: "Work", quantity: 1, unitPriceCents: 10_000, vatRateBps: 2100 }];

beforeEach(async () => {
  t = await createTestApp();
  owner = await t.signIn();
  contactId = (await post<{ id: string }>("/api/crm/contacts", { name: "Baltic Build" })).id;
});
afterEach(() => t.dispose());

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await t.request(path, { method: "POST", cookie: owner, json: body });
  expect(response.status, path).toBeLessThan(300);
  return json<T>(response);
}
const quote = async () => (await post<{ number: string }>("/api/quotes", { contactId, lines })).number;
const invoice = async () => (await post<{ invoice: { number: string } }>(`/api/invoices/${(await post<{ id: string }>("/api/invoices", { contactId, lines })).id}/issue`, {})).invoice.number;

/** Saves in Settings → Company. Returns what is wrong per field, or null when it was saved. */
async function save(invoicePrefix: string, quotePrefix: string): Promise<Record<string, string> | null> {
  const response = await t.request("/api/settings/business", { method: "PUT", cookie: owner, json: { name: "Acme", invoicePrefix, quotePrefix } });
  return response.status === 422 ? (await json<{ error: { issues: Record<string, string> } }>(response)).error.issues : null;
}

// Data from before quotes had a row of their own, written the way that version did.
const run = (...statements: string[]) => t.db.batch(statements.map((sql) => t.db.prepare(sql)));
const oldPrefixes = (invoicePrefix: string, quotePrefix: string) => run(`INSERT INTO settings (key, value) VALUES ('business', '${JSON.stringify({ name: "Acme", invoicePrefix, quotePrefix })}')`);
const oldCount = (prefix: string, value: number) => `INSERT INTO sequences (name, value) VALUES ('${prefix}-${year}', ${value}) ON CONFLICT(name) DO UPDATE SET value = excluded.value`;
const oldQuote = (number: string) => `INSERT INTO quotes (id, number, contact_id, issue_date, valid_until, currency) VALUES ('qt_${number}', '${number}', '${contactId}', '${year}-01-01', '${year}-01-31', 'EUR')`;
const oldInvoice = (number: string) => `INSERT INTO invoices (id, number, contact_id, status, issue_date, currency) VALUES ('inv_${number}', '${number}', '${contactId}', 'issued', '${year}-01-01', 'EUR')`;

it("goes on where both are, also after a quote that the version from before made during the deploy", async () => {
  await run(oldQuote(`Q-${year}-0001`), oldQuote(`Q-${year}-0003`), oldCount("Q", 3), oldInvoice(`INV-${year}-0001`), oldInvoice(`INV-${year}-0002`), oldCount("INV", 2));
  expect([await quote(), await invoice()]).toEqual([`Q-${year}-0004`, `INV-${year}-0003`]);
  await run(oldQuote(`Q-${year}-0005`), oldCount("Q", 5));
  expect([await quote(), await quote(), await invoice()]).toEqual([`Q-${year}-0006`, `Q-${year}-0007`, `INV-${year}-0004`]);
});

it("with one prefix for both, jumps over the numbers quotes took before and never again", async () => {
  await oldPrefixes("INV", "INV");
  await run(oldQuote(`INV-${year}-0001`), oldInvoice(`INV-${year}-0002`), oldQuote(`INV-${year}-0003`), oldCount("INV", 3));
  const quotes = [await quote(), await quote()];
  const invoices = [await invoice(), await invoice()];
  quotes.push(await quote());
  invoices.push(await invoice());
  expect(invoices).toEqual([`INV-${year}-0004`, `INV-${year}-0005`, `INV-${year}-0006`]);
  expect(new Set(quotes).size).toBe(3);
});

it("never takes the invoice counter back when it was set by hand to go on from another system", async () => {
  await oldPrefixes("INV", "INV");
  await run(oldCount("INV", 120));
  expect([await quote(), await invoice(), await quote(), await invoice()].filter((_, index) => index % 2)).toEqual([`INV-${year}-0121`, `INV-${year}-0122`]);
});

it("does not save a prefix that the other already has numbers with", async () => {
  await run(oldQuote(`A-${year}-0001`), oldQuote(`Long-${year}-${year}-0001`), oldInvoice(`INV-${year}-0001`));
  const taken = (used: string) => ({ invoicePrefix: `Quotes already have numbers that start with ${used}. Choose another prefix for invoices.` });
  for (const typed of ["A", "a", " A "]) expect(await save(typed, "Q"), typed).toEqual(taken("A"));
  expect(await save(`long-${year}`, "Q")).toEqual(taken(`Long-${year}`));
  expect(await save("F", "inv")).toEqual({ quotePrefix: "Invoices already have numbers that start with INV. Choose another prefix for quotes." });
  // Both at once. "Long" is free: the prefix in use ends in the year.
  expect(await save("A", "INV")).toEqual({ ...taken("A"), quotePrefix: "Invoices already have numbers that start with INV. Choose another prefix for quotes." });
  expect(await save("Long", "Q")).toBeNull();
  // Going back to one's own prefix is fine.
  expect(await save("INV", "A")).toBeNull();
});

it("leaves an unchanged prefix alone, so equal ones from before need only another prefix for quotes", async () => {
  await oldPrefixes("INV", "INV");
  await run(oldQuote(`INV-${year}-0001`), oldInvoice(`INV-${year}-0002`), oldCount("INV", 2));
  expect(await save("INV", "INV")).toEqual({ quotePrefix: "Invoices use this prefix too. Choose another one for quotes." });
  expect(await save("INV", "Q")).toBeNull();
  expect([await quote(), await invoice()]).toEqual([`Q-${year}-0001`, `INV-${year}-0003`]);
});

it("goes on in the version from before after the statement in docs/deployment.md", async () => {
  await run(oldQuote(`Q-${year}-0003`), oldCount("Q", 3), oldCount("INV", 7));
  expect([await quote(), await quote()]).toEqual([`Q-${year}-0004`, `Q-${year}-0005`]);
  await run(readFileSync(join(process.cwd(), "docs/deployment.md"), "utf8").match(/--command "(INSERT INTO sequences [^"]+)"/u)![1]);
  const counts = await t.db.prepare("SELECT name, value FROM sequences WHERE name NOT LIKE '%:quotes' ORDER BY name").all();
  expect(counts.results).toEqual([
    { name: `INV-${year}`, value: 7 },
    { name: `Q-${year}`, value: 5 },
  ]);
});
