import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serverModules } from "@/modules/server";
import { toolInputJsonSchema } from "@/worker/mcp/arguments";
import { allTools } from "@/worker/mcp/routes";
import { createTestApp, json, type TestApp } from "./helpers";

type Issues = Record<string, string>;
type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; items?: Schema; anyOf?: Schema[] };

const LEAVE_OUT = "Send a value, or leave the field out if it is optional.";

let t: TestApp;
let owner: string;
let token: string;

beforeAll(async () => {
  t = await createTestApp();
  owner = await t.signIn();
  token = await t.createToken(owner, "owner");
});
afterAll(() => t.dispose());

/** The messages a tool answers with, by field. */
async function refused(name: string, args: unknown): Promise<Issues> {
  const response = await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
  const { result } = await json<{ result: { isError?: boolean; structuredContent: { error: { issues: Issues } } } }>(response);
  expect(result.isError, name).toBe(true);
  return result.structuredContent.error.issues;
}

describe("what a tool says about a wrong value", () => {
  it("names the unit of money and rates, because an amount would be sent as cents", async () => {
    const product = (values: object) => refused("catalog_create_product", { sku: "A-1", name: "Gate", ...values });
    const cents = "Send a whole number of cents, 0 to 1000000000 (1250 = 12.50).";
    expect(await product({ priceCents: "10000", vatRateBps: "21" })).toEqual({ priceCents: cents, vatRateBps: "Send a whole number of basis points, 0 to 10000 (2100 = 21%)." });
    expect(await product({ priceCents: 2_000_000_000 })).toEqual({ priceCents: cents });
    expect(await refused("crm_create_lead", { name: "Ona", valueCents: -1 })).toEqual({ valueCents: "Send a whole number of cents, 0 or more (1250 = 12.50)." });
    expect(await refused("invoices_record_payment", { invoiceId: "inv_1", amountCents: 0, paidOn: "2026-03-02" })).toEqual({ amountCents: "Send a whole number of cents, 1 or more (1250 = 12.50)." });
  });

  it("never asks to fill in a field that may be left out", async () => {
    expect(await refused("crm_create_contact", { name: "Ona", phone: null, companyName: null, email: null, kind: null })).toEqual({ phone: LEAVE_OUT, companyName: LEAVE_OUT, email: LEAVE_OUT, kind: LEAVE_OUT });
    expect(await refused("crm_create_lead", { name: "Ona", valueCents: null })).toEqual({ valueCents: LEAVE_OUT });
    expect(await refused("crm_update_contact", { contactId: "ct_1", changes: { phone: null } })).toEqual({ "changes.phone": LEAVE_OUT });
  });

  it("says which field is required, and keeps the messages a schema brings itself", async () => {
    expect(await refused("crm_get_contact", {})).toEqual({ contactId: "This field is required." });
    expect(await refused("crm_create_contact", { name: "", email: "ona@" })).toEqual({ name: "Enter a name.", email: "Enter a valid email." });
  });

  it("holds for every tool", async () => {
    /** Text for each amount and rate, null for each field that may be left out but not be null. */
    const misuse = ({ properties = {}, required = [] }: Schema): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(properties).flatMap(([name, field]): Array<[string, unknown]> => {
          if (/(?:Cents|Bps)$/u.test(name)) return [[name, "100"]];
          if (field.properties) return [[name, misuse(field)]];
          if (field.items?.properties) return [[name, [misuse(field.items)]]];
          return required.includes(name) || field.anyOf?.some(({ type }) => type === "null") ? [] : [[name, null]];
        }),
      );
    let amounts = 0;
    let nulls = 0;
    for (const tool of allTools(serverModules)) {
      const args = misuse(toolInputJsonSchema(tool) as Schema);
      if (!Object.keys(args).length) continue;
      for (const [path, message] of Object.entries(await refused(tool.name, args))) {
        const label = `${tool.name} ${path}: ${message}`;
        expect(message, label).not.toBe("Fill this in.");
        if (/(?:Cents|Bps)$/u.test(path)) {
          expect(message, label).toMatch(/^Send a whole number of (?:cents|basis points)\b/u);
          amounts += 1;
        } else if (message === LEAVE_OUT) nulls += 1;
      }
    }
    expect(amounts).toBeGreaterThan(15);
    expect(nulls).toBeGreaterThan(50);
  });
});

describe("the same values over the REST API", () => {
  const create = async (path: string, body: unknown, as: { token: string } | { cookie: string }) => {
    const response = await t.request(path, { method: "POST", json: body, ...as });
    expect(response.status).toBe(422);
    return (await json<{ error: { issues: Issues } }>(response)).error.issues;
  };

  it("names the unit when text arrives for a number, which no form sends", async () => {
    expect(await create("/api/catalog/products", { sku: "A-1", name: "Gate", priceCents: "10000", vatRateBps: "21" }, { token })).toEqual({
      priceCents: "Send a whole number of cents, 0 to 1000000000 (1250 = 12.50).",
      vatRateBps: "Send a whole number of basis points, 0 to 10000 (2100 = 21%).",
    });
  });

  it("keeps amounts and Fill this in for the forms", async () => {
    expect(await create("/api/catalog/products", { sku: "A-1", name: "Gate", priceCents: 2_000_000_000 }, { cookie: owner })).toEqual({ priceCents: "Enter an amount from 0.00 to 10,000,000.00." });
    expect(await create("/api/crm/leads", { name: "Ona", valueCents: null }, { cookie: owner })).toEqual({ valueCents: "Fill this in." });
  });
});
