import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InvoiceActionResult, InvoiceDetail } from "@/modules/invoices/shared/schema";
import type { QuoteDetail, QuoteSendResult } from "@/modules/quotes/shared/schema";
import { lineInputSchema } from "@/shared/lines";
import { documentTotals, lineSubtotalCents, vatByRate } from "@/shared/money";
import { createTestApp, json, type TestApp } from "./helpers";

const net = (quantity: number, unitPriceCents: number, discountBps = 0) => lineSubtotalCents({ quantity, unitPriceCents, vatRateBps: 2100, discountBps });

/** The same amount from whole numbers only: the quantity in ten-thousandths, and what is left after dividing decides the rounding. */
function reference(units: number, unitPriceCents: number, discountBps: number): number {
  const exact = BigInt(units) * BigInt(unitPriceCents) * BigInt(10_000 - discountBps);
  const left = exact % 100_000_000n;
  return Number(exact / 100_000_000n) + (left >= 50_000_000n ? 1 : 0);
}

describe("line amounts", () => {
  it("round half a cent up", () => {
    expect(net(0.35, 90)).toBe(32); // 31.5
    expect(net(1.15, 3050)).toBe(3508); // 3507.5
    expect(net(0.29, 50)).toBe(15); // 14.5
    expect(net(0.5, 1)).toBe(1);
    expect(net(0.0001, 5000)).toBe(1);
  });

  it("round less than half a cent down", () => {
    expect(net(0.3499, 90)).toBe(31); // 31.491
    expect(net(1.1499, 3050)).toBe(3507); // 3507.195
    expect(net(0.4999, 1)).toBe(0);
  });

  it("are rounded once, after the discount", () => {
    expect(net(0.35, 700, 1000)).toBe(221); // 245 - 10% = 220.5
    expect(net(1.05, 10, 5000)).toBe(5); // 10.5 - 50% = 5.25, not 11 - 50% = 5.5
    expect(net(2.5, 1999, 1000)).toBe(4498); // 4497.75
    expect(net(1.15, 3050, 10_000)).toBe(0);
  });

  it("keep every digit at the largest quantity, price and discount", () => {
    expect(net(1_000_000, 1_000_000_000)).toBe(1_000_000_000_000_000);
    expect(net(999_999.9999, 999_999_999)).toBe(999_999_998_900_000);
    expect(net(999_999.9999, 999_999_999, 9999)).toBe(99_999_999_890);
    expect(net(999_999.9984, 999_999_750)).toBe(999_999_748_400_000); // …000.4
    expect(net(999_999.9984, 999_999_750, 1000)).toBe(899_999_773_560_000); // …000.36
    expect(net(9999.8919, 999_999_995, 750)).toBe(9_249_899_961_250); // …250.49996
  });

  it("agree with whole-number arithmetic on thousands of lines", () => {
    const lines: Array<[units: number, unitPriceCents: number, discountBps: number]> = [];
    // Everyday lines, where half cents are common: up to 10 pcs in steps of 0.05, up to €5 in steps of €0.05.
    for (let units = 500; units <= 100_000; units += 500) for (let price = 5; price <= 500; price += 5) lines.push([units, price, 0], [units, price, 1000]);
    // Lines of every size the schema allows, the same ones on each run.
    let seed = 1;
    const upTo = (max: number) => Math.ceil(((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647) * max);
    for (let i = 0; i < 5000; i += 1) lines.push([upTo(10 ** (1 + (i % 10))), upTo(10 ** (1 + (i % 9))), upTo(10_000)]);

    expect(lines.filter(([units, price, discount]) => net(units / 10_000, price, discount) !== reference(units, price, discount))).toEqual([]);
  });

  it("can be previewed while the numbers are still being typed", () => {
    // The server refuses all of these. The editor must not break on them.
    expect(net(Infinity, 3050)).toBeNaN();
    expect(documentTotals([{ quantity: 1, unitPriceCents: Infinity, vatRateBps: 2100 }]).totalCents).toBeNaN();
    expect(net(-1.15, 3050)).toBe(-3508);
    expect(net(1, 1000, 15_000)).toBe(-500);
  });
});

describe("VAT", () => {
  it("is rounded once per rate, on the sum of its lines", () => {
    const line = (unitPriceCents: number, vatRateBps: number) => ({ quantity: 1, unitPriceCents, vatRateBps });
    expect(documentTotals([line(50, 900), line(12, 2100), line(12, 2100), line(12, 2100)])).toEqual({
      subtotalCents: 86,
      vatCents: 13,
      totalCents: 99,
      vatGroups: [
        { rateBps: 2100, baseCents: 36, vatCents: 8 }, // 7.56; per line it would be 3 × 3 = 9
        { rateBps: 900, baseCents: 50, vatCents: 5 }, // 4.5
      ],
    });
  });

  it("keeps every digit near the largest document", () => {
    expect(vatByRate([{ vatRateBps: 2101, subtotalCents: 9_999_999_997_099 }])[0].vatCents).toBe(2_100_999_999_390); // …390.4999
  });
});

describe("quantities", () => {
  const check = (quantity: number) => lineInputSchema.shape.quantity.safeParse(quantity);

  it("have at most 4 decimals", () => {
    for (const quantity of [0.00001, 1e-7, 1.23456, 10 / 3, 0.1 + 0.2]) expect(check(quantity).error?.issues[0].message, String(quantity)).toBe("Use at most 4 decimals.");
    const allowed = [1, 2.5, 0.0001, 999_999.9999, 1_000_000];
    for (let units = 1; units < 10_000_000_000; units = Math.ceil(units * 1.01)) allowed.push(units / 10_000);
    expect(allowed.filter((quantity) => !check(quantity).success)).toEqual([]);
  });
});

describe("documents", () => {
  let t: TestApp;
  let owner: string;
  let contactId: string;
  const tube = { description: "Steel tube", quantity: 1.15, unitPriceCents: 3050, vatRateBps: 2100 };
  const exact = { subtotalCents: 3508, vatCents: 737, totalCents: 4245 };
  /** What the same line was stored as while half a cent could round down. */
  const earlier = { subtotalCents: 3507, vatCents: 736, totalCents: 4243 };

  const post = <T>(path: string, body: unknown = {}) => t.request(path, { method: "POST", cookie: owner, json: body }).then((response) => json<T>(response));
  const read = <T>(path: string) => t.request(path, { cookie: owner }).then((response) => json<T>(response));
  const page = (url: string) => t.request(new URL(url).pathname).then((response) => response.text());

  async function storeEarlier(document: "quote" | "invoice", id: string): Promise<void> {
    await t.db.batch([
      t.db.prepare(`UPDATE ${document}_lines SET subtotal_cents = ? WHERE ${document}_id = ?`).bind(earlier.subtotalCents, id),
      t.db.prepare(`UPDATE ${document}s SET subtotal_cents = ?, vat_cents = ?, total_cents = ? WHERE id = ?`).bind(earlier.subtotalCents, earlier.vatCents, earlier.totalCents, id),
    ]);
  }

  function expectEarlier(document: QuoteDetail | InvoiceDetail): void {
    expect(document).toMatchObject({ ...earlier, vatGroups: [{ rateBps: 2100, baseCents: 3507, vatCents: 736 }] });
    expect(document.lines.map((line) => line.subtotalCents)).toEqual([3507]);
  }

  function expectEarlierPage(html: string): void {
    for (const amount of ["€35.07", "€7.36", "€42.43"]) expect(html).toContain(amount);
    for (const amount of ["€35.08", "€7.37", "€42.45"]) expect(html).not.toContain(amount);
  }

  beforeAll(async () => {
    t = await createTestApp();
    owner = await t.signIn();
    contactId = (await post<{ id: string }>("/api/crm/contacts", { name: "Baltic Build UAB", email: "orders@balticbuild.test" })).id;
  });
  afterAll(() => t.dispose());

  it("are priced exactly when they are saved", async () => {
    expect(await post("/api/quotes", { contactId, lines: [tube] })).toMatchObject(exact);
    expect(await post("/api/invoices", { contactId, lines: [tube] })).toMatchObject(exact);
  });

  it("refuse a quantity with more than 4 decimals, for people and agents", async () => {
    const lines = [tube, { ...tube, quantity: 1.23456 }];
    const issues = { "lines.1.quantity": "Use at most 4 decimals." };
    type Refusal = { error: { issues: unknown } };
    for (const path of ["/api/quotes", "/api/invoices"]) {
      const response = await t.request(path, { method: "POST", cookie: owner, json: { contactId, lines } });
      expect(response.status).toBe(422);
      expect((await json<Refusal>(response)).error.issues).toEqual(issues);
    }

    const token = await t.createToken(owner);
    const rpc = async <T>(method: string, params: unknown = {}) => {
      const response = await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method, params } });
      return (await json<{ result: T }>(response)).result;
    };
    const { tools } = await rpc<{ tools: Array<{ name: string; inputSchema: unknown }> }>("tools/list");
    for (const name of ["quotes_create", "invoices_create_draft"]) {
      expect(JSON.stringify(tools.find((tool) => tool.name === name)?.inputSchema), name).toContain("At most 4 decimals");
      const { isError, structuredContent } = await rpc<{ isError?: boolean; structuredContent: Refusal }>("tools/call", { name, arguments: { contactId, lines } });
      expect([isError, structuredContent.error.issues], name).toEqual([true, issues]);
    }
  });

  it("show a sent quote as it was sent, and invoice what the customer accepted", async () => {
    const { id } = await post<QuoteDetail>("/api/quotes", { contactId, lines: [tube] });
    const { publicUrl } = await post<QuoteSendResult>(`/api/quotes/${id}/send`);
    await storeEarlier("quote", id);
    expectEarlier(await read(`/api/quotes/${id}`));
    expectEarlierPage(await page(publicUrl));

    await post(`/api/quotes/${id}/mark`, { status: "accepted" });
    const invoice = await post<InvoiceDetail>(`/api/invoices/from-quote/${id}`);
    expectEarlier(invoice);

    // Saving the lines of a draft prices them again.
    const saved = await t.request(`/api/invoices/${invoice.id}`, { method: "PATCH", cookie: owner, json: { lines: [tube] } });
    expect(await json(saved)).toMatchObject(exact);
  });

  it("show an issued invoice as it was issued", async () => {
    const { id } = await post<InvoiceDetail>("/api/invoices", { contactId, lines: [tube] });
    const { publicUrl } = await post<InvoiceActionResult>(`/api/invoices/${id}/issue`, { send: true });
    await storeEarlier("invoice", id);
    expectEarlier(await read(`/api/invoices/${id}`));
    expectEarlierPage(await page(publicUrl!));
  });

  it("stored with more decimals can still be invoiced and duplicated", async () => {
    const { id } = await post<QuoteDetail>("/api/quotes", { contactId, lines: [{ ...tube, quantity: 3.3333, unitPriceCents: 5000 }] });
    await t.db.prepare("UPDATE quote_lines SET quantity = ? WHERE quote_id = ?").bind(10 / 3, id).run();
    await post(`/api/quotes/${id}/mark`, { status: "accepted" });

    const invoice = await post<InvoiceDetail>(`/api/invoices/from-quote/${id}`);
    expect(invoice.lines.map((line) => [line.quantity, line.subtotalCents])).toEqual([[10 / 3, 16_667]]);
    const copy = await post<QuoteDetail>(`/api/quotes/${id}/duplicate`);
    expect(copy.lines.map((line) => [line.quantity, line.subtotalCents])).toEqual([[3.3333, 16_667]]);
  });
});
