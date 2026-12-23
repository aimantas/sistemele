import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, json, type TestApp } from "./helpers";

type Refusal = { error: { code: string; message: string; issues?: Record<string, string> } };

let t: TestApp;
let owner: string;

beforeAll(async () => {
  t = await createTestApp();
  owner = await t.signIn();
});
afterAll(() => t.dispose());

describe("CRM requests the API cannot use", () => {
  it.each([
    ["POST", "/leads"],
    ["PATCH", "/leads/ld_1"],
    ["POST", "/leads/ld_1/convert"],
    ["POST", "/contacts"],
    ["PATCH", "/contacts/ct_1"],
    ["POST", "/stages"],
    ["POST", "/stages/order"],
    ["PATCH", "/stages/proposal"],
    ["POST", "/deals"],
    ["PATCH", "/deals/dl_1"],
    ["POST", "/deals/dl_1/move"],
    ["POST", "/activities"],
  ])("answers malformed or missing JSON on %s %s with a 400", async (method, path) => {
    for (const body of ["{", undefined]) {
      const response = await t.request(`/api/crm${path}`, { method, cookie: owner, body, headers: { "content-type": "application/json" } });
      expect(response.status).toBe(400);
      expect(await json(response)).toEqual({ error: { code: "bad_request", message: "Send a JSON body." } });
    }
  });

  it.each(["/leads", "/contacts"])("pages %s in whole steps", async (path) => {
    const page = (query: string) => t.request(`/api/crm${path}?${query}`, { cookie: owner });
    const issues = async (query: string) => {
      const response = await page(query);
      expect(response.status, query).toBe(422);
      return (await json<Refusal>(response)).error.issues;
    };
    expect(await issues("limit=1.5&offset=0.5")).toEqual({ limit: "Enter a whole number.", offset: "Enter a whole number." });
    expect(await issues("limit=abc")).toEqual({ limit: "Enter a number." });

    for (const name of ["Page One", "Page Two", "Page Three"]) await t.request(`/api/crm${path}`, { method: "POST", cookie: owner, json: { name } });
    const rows = async (query: string) => (await json<{ items: unknown[] }>(await page(`q=page&${query}`))).items.length;
    // More than a page holds is still cut to the largest page, so scripts that ask for 500 keep working.
    expect(await rows("limit=500")).toBe(3);
    expect(await rows("limit=2")).toBe(2);
    expect(await rows("limit=2&offset=2")).toBe(1);
  });
});
