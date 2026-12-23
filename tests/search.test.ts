import { readdirSync, readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { updateProduct } from "@/modules/catalog/server/service";
import { updateEntry } from "@/modules/content/server/service";
import { updateLead } from "@/modules/crm/server/leads";
import { updateContact, updateDeal } from "@/modules/crm/server/service";
import { serverModules } from "@/modules/server";
import type { ModuleContext } from "@/modules/types.server";
import type { SearchResponse } from "@/shared/api";
import { SEARCH_MAX } from "@/shared/search";
import { createModuleContext } from "@/worker/context";
import { resetDemoData, splitSql } from "@/worker/demo";
import { foldLikeSql, foldText, phoneDigits, searchText, SQL_LETTERS, textSearch } from "@/worker/lib/search";
import { createTestApp, json, migrationStatements, raceBeforeWrite, type TestApp } from "./helpers";

type Item = { id: string; name?: string; title?: string; number?: string | null; slug?: string };

const LISTS = ["/api/catalog/products", "/api/crm/contacts", "/api/crm/leads", "/api/quotes", "/api/invoices", "/api/content/entries"];
const TOO_LONG = `Shorten the search to ${SEARCH_MAX} characters or fewer.`;
/** Text that broke a LIKE pattern or could break the SQL around it. */
const ODD = ["ž".repeat(SEARCH_MAX), "a ".repeat(SEARCH_MAX / 2), "%_\\'\"[*?", "\u0000", "\u0301\u0308", "+ - ( )", "1".repeat(SEARCH_MAX)];

let t: TestApp;
let owner: string;
let token: string;

const post = async <T = Item>(path: string, body: Record<string, unknown>) => {
  const response = await t.request(path, { method: "POST", cookie: owner, json: body });
  expect(response.status, `${path} ${JSON.stringify(body).slice(0, 120)}`).toBeLessThan(300);
  return json<T>(response);
};
const search = (path: string, q: string) => t.request(`${path}${path.includes("?") ? "&" : "?"}q=${encodeURIComponent(q)}`, { cookie: owner });
/** Titles a list returns for `q`, in order. */
const find = async (path: string, q: string) => (await json<{ items: Item[] }>(await search(path, q))).items.map((item) => item.name ?? item.title ?? item.number);
const findEverywhere = async (q: string) => (await json<SearchResponse>(await search("/api/search", q))).items.map((item) => item.title);

async function mcp<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const response = await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method, params } });
  expect(response.status).toBe(200);
  return (await json<{ result: T }>(response)).result;
}
const callTool = (name: string, args: Record<string, unknown>) =>
  mcp<{ isError?: boolean; content: Array<{ text: string }>; structuredContent: { items: Item[] } }>("tools/call", { name, arguments: args });

type Row = Record<string, string | null>;
/** What each table's search_text must hold, whoever wrote the record: a service, the migration or the seed. */
const RECORDS: Array<[sql: string, expected: (row: Row) => string]> = [
  ["SELECT search_text, name, sku FROM products", (row) => searchText(row.name!, row.sku!)],
  ["SELECT search_text, name, email, company_name AS company, phone FROM contacts", (row) => searchText(row.name!, row.email!, row.company!, row.phone!, phoneDigits(row.phone!))],
  ["SELECT search_text, name, email, company, phone FROM leads", (row) => searchText(row.name!, row.email!, row.company!, row.phone!, phoneDigits(row.phone!))],
  ["SELECT search_text, title FROM deals", (row) => searchText(row.title!)],
  ["SELECT search_text, number FROM quotes", (row) => searchText(row.number!)],
  ["SELECT search_text, number, json_extract(buyer, '$.name') AS buyer FROM invoices", (row) => (row.number ? searchText(row.number, row.buyer!) : "")],
  ["SELECT search_text, title, slug FROM content_entries", (row) => searchText(row.title!, row.slug!)],
];
async function expectSearchText(db: D1Database): Promise<void> {
  // One batch: every call to the test database opens a connection, and a Mac runs out of them.
  const tables = await db.batch<Row>(RECORDS.map(([sql]) => db.prepare(sql)));
  for (const [index, [sql, expected]] of RECORDS.entries()) {
    const { results } = tables[index];
    expect(results.length, sql).toBeGreaterThan(0);
    for (const row of results) expect(row.search_text, sql).toBe(expected(row));
  }
}

beforeAll(async () => {
  t = await createTestApp();
  owner = await t.signIn();
  token = await t.createToken(owner, "owner");

  await post("/api/catalog/products", { name: "Guminė sąvarža", sku: "GS-1", priceCents: 250 });
  await post("/api/catalog/products", { name: "Sąvarža vamzdžiui 40 mm", sku: "SV-40", priceCents: 120 });
  await post("/api/catalog/products", { name: "100% vilna", sku: "V_1" });
  await post("/api/catalog/products", { name: "100 m kabelis", sku: "KB-100" });
  const contact = await post("/api/crm/contacts", { name: "Ąžuolo baldai, UAB", email: "labas@azuolas.test", phone: "+370 611 11111" });
  await post("/api/crm/contacts", { name: "Rūta Žukauskienė", companyName: "Trečias ąžuolas", phone: "8 (46) 222-333" });
  await post("/api/crm/leads", { name: "Łukasz Grün", company: "Strauß & Søn", phone: "(8-622) 33 444" });
  await post("/api/crm/deals", { contactId: contact.id, title: "Lentynos sandėliui" });
  const lines = [{ description: "Darbas", quantity: 1, unit: "h", unitPriceCents: 1000, vatRateBps: 2100 }];
  await post("/api/quotes", { contactId: contact.id, lines });
  const invoice = await post("/api/invoices", { contactId: contact.id, lines });
  await post("/api/invoices", { contactId: contact.id, lines });
  await post(`/api/invoices/${invoice.id}/issue`, {});
  await post("/api/content/entries", { type: "page", title: "Apie mūsų dirbtuves" });
  await post("/api/content/entries", { type: "post", title: "Kaip matuojame vartus" });
});
afterAll(() => t.dispose());

describe("long names", () => {
  const title = "How we measure, cut and weld a steel gate for a sloped yard. ".repeat(4).slice(0, 199).padEnd(200, "x");

  it.each([
    ["post", "/api/content/entries", { type: "post", title }],
    ["page", "/api/content/entries", { type: "page", title }],
    ["product", "/api/catalog/products", { name: title }],
    ["one-word post", "/api/content/entries", { type: "post", title: "ž".repeat(200) }],
  ])("creates a %s with a 200-character title, and more with the same one", async (kind, path, body) => {
    const slugs: string[] = [];
    for (let n = 1; n <= 3; n++) slugs.push((await post(path, path.includes("catalog") ? { ...body, sku: `LONG-${kind}-${n}` } : body)).slug!);
    expect(new Set(slugs).size).toBe(3);
    expect(slugs[1]).toMatch(/-2$/u);
    expect(slugs[2]).toMatch(/-3$/u);
    for (const slug of slugs) expect(slug.length).toBeLessThanOrEqual(80);
  });

  it("numbers a slug without counting longer names that start the same", async () => {
    const slug = async (body: string) => (await post("/api/content/entries", { type: "post", title: body })).slug;
    expect(await slug("Steel gates")).toBe("steel-gates");
    expect(await slug("Steel gate")).toBe("steel-gate");
    expect(await slug("Steel gate for a yard")).toBe("steel-gate-for-a-yard");
    expect(await slug("Steel gate")).toBe("steel-gate-2");
    expect((await post("/api/content/entries", { type: "page", title: "Blog" })).slug).toBe("blog-2");
  });
});

describe("what a search finds", () => {
  it("ignores accents and capitals, in lists, global search and tools", async () => {
    expect(await find("/api/catalog/products", "savarza")).toEqual(["Sąvarža vamzdžiui 40 mm", "Guminė sąvarža"]);
    expect(await find("/api/catalog/products", "SĄVARŽA")).toHaveLength(2);
    expect(await findEverywhere("savarza")).toEqual(["Sąvarža vamzdžiui 40 mm", "Guminė sąvarža"]);
    expect((await callTool("catalog_list_products", { query: "savarza" })).structuredContent.items).toHaveLength(2);
    expect((await callTool("core_search", { query: "savarza" })).structuredContent.items).toHaveLength(2);
    expect(await find("/api/crm/leads", "lukasz grun")).toEqual(["Łukasz Grün"]);
    expect(await find("/api/crm/leads", "strauss son")).toEqual(["Łukasz Grün"]);
    expect(await find("/api/content/entries", "musu")).toEqual(["Apie mūsų dirbtuves"]);
  });

  it("takes % and _ as ordinary characters", async () => {
    expect(await find("/api/catalog/products", "100%")).toEqual(["100% vilna"]);
    expect(await find("/api/catalog/products", "100")).toEqual(["100 m kabelis", "100% vilna"]);
    expect(await find("/api/catalog/products", "v_1")).toEqual(["100% vilna"]);
    expect(await find("/api/catalog/products", "v%1")).toEqual([]);
  });

  it("matches every word, in any order", async () => {
    expect(await find("/api/catalog/products", "40 savarza")).toEqual(["Sąvarža vamzdžiui 40 mm"]);
    expect(await find("/api/catalog/products", "  sv-40   vamzdziui ")).toEqual(["Sąvarža vamzdžiui 40 mm"]);
    expect(await find("/api/catalog/products", "savarza vilna")).toEqual([]);
    expect(await findEverywhere("sandeliui lentynos")).toEqual(["Lentynos sandėliui"]);
  });

  it("finds documents and deals by their contact's name, not by the rest of the contact", async () => {
    expect(await findEverywhere("azuolo lentynos")).toEqual(["Lentynos sandėliui"]);
    expect(await find("/api/quotes", "baldai azuolo")).toHaveLength(1);
    expect(await find("/api/invoices", "azuolo")).toHaveLength(2);
    for (const path of ["/api/quotes", "/api/invoices"]) expect(await find(path, "labas@azuolas.test")).toEqual([]);
    expect(await findEverywhere("labas@azuolas.test")).toEqual(["Ąžuolo baldai, UAB"]);
  });

  it("finds an invoice by its number, the name printed on it and the contact's new name", async () => {
    const { items } = await json<{ items: Item[] }>(await search("/api/invoices?status=issued", ""));
    const number = items[0].number!;
    expect(await find("/api/invoices", number.toLowerCase())).toEqual([number]);
    const contact = (await json<{ items: Item[] }>(await search("/api/crm/contacts", "azuolo baldai"))).items[0];
    await t.request(`/api/crm/contacts/${contact.id}`, { method: "PATCH", cookie: owner, json: { name: "Klevo baldai, UAB" } });
    expect(await find("/api/invoices", "klevo")).toHaveLength(2);
    expect(await find("/api/invoices", "azuolo")).toEqual([number]);
    expect(await find("/api/quotes", "azuolo")).toEqual([]);
    await t.request(`/api/crm/contacts/${contact.id}`, { method: "PATCH", cookie: owner, json: { name: "Ąžuolo baldai, UAB" } });
  });

  it.each(["+370 611 11111", "8 611 11111", "(8-611) 11 111", "0037061111111", "37061111111", "611.11.111", "611 11", "Baldai 8 611 11111"])("finds the phone number +370 611 11111 typed as %s", async (typed) => {
    expect(await find("/api/crm/contacts", typed)).toEqual(["Ąžuolo baldai, UAB"]);
    expect(await findEverywhere(typed)).toEqual(["Ąžuolo baldai, UAB"]);
    expect((await callTool("crm_list_contacts", { query: typed })).structuredContent.items).toHaveLength(1);
  });

  it("finds a lead's phone number, and no one else's", async () => {
    for (const typed of ["+370 622 33444", "862233444", "(8-622) 33 444"]) expect(await find("/api/crm/leads", typed)).toEqual(["Łukasz Grün"]);
    expect(await find("/api/crm/leads", "+370 622 33445")).toEqual([]);
    expect(await find("/api/crm/contacts", "+370 622 33444")).toEqual([]);
  });

  it("lists titles that start with the query first", async () => {
    // Products are listed by name, contacts by last edit: alone, either would put the other one first.
    expect(await find("/api/catalog/products?limit=1", "sąvarža")).toEqual(["Sąvarža vamzdžiui 40 mm"]);
    const ruta = (await json<{ items: Item[] }>(await search("/api/crm/contacts", "ruta"))).items[0];
    await t.request(`/api/crm/contacts/${ruta.id}`, { method: "PATCH", cookie: owner, json: { notes: "Edited last" } });
    expect(await find("/api/crm/contacts", "azuol")).toEqual(["Ąžuolo baldai, UAB", "Rūta Žukauskienė"]);
    // Global search lists contacts before products, but not before one that starts with the query.
    await post("/api/catalog/products", { name: "Trečias aukštas", sku: "TA-3" });
    expect(await findEverywhere("trecias")).toEqual(["Trečias aukštas", "Rūta Žukauskienė"]);
  });

  it("finds nothing for text without a letter, digit or sign", async () => {
    for (const q of ["´´", "\u0301\u0308", "\u0000"]) {
      for (const path of LISTS) expect(await find(path, q), `${path} ${JSON.stringify(q)}`).toEqual([]);
      expect(await findEverywhere(`${q}${q}`), JSON.stringify(q)).toEqual([]);
    }
    expect((await find("/api/catalog/products", "  ")).length).toBeGreaterThan(0);
  });

  it("follows a record when it is renamed", async () => {
    const product = await post("/api/catalog/products", { name: "Senas pavadinimas", sku: "REN-1" });
    await t.request(`/api/catalog/products/${product.id}`, { method: "PATCH", cookie: owner, json: { name: "Naujas užraktas" } });
    expect(await find("/api/catalog/products", "senas")).toEqual([]);
    expect(await find("/api/catalog/products", "uzraktas ren-1")).toEqual(["Naujas užraktas"]);
  });
});

describe("global search next to the one before search_text", () => {
  // What it ran for each type, with its own limit, before accents and word order stopped mattering.
  const BEFORE: Record<string, string> = {
    contact: "SELECT id FROM contacts WHERE archived_at IS NULL AND (name LIKE ?1 OR email LIKE ?1 OR company_name LIKE ?1) ORDER BY updated_at DESC LIMIT 8",
    lead: "SELECT id FROM leads WHERE status <> 'converted' AND (name LIKE ?1 OR email LIKE ?1 OR company LIKE ?1) ORDER BY updated_at DESC LIMIT 5",
    product: "SELECT id FROM products WHERE status = 'active' AND (name LIKE ?1 OR sku LIKE ?1) ORDER BY name COLLATE NOCASE LIMIT 8",
    quote: "SELECT q.id FROM quotes q JOIN contacts c ON c.id = q.contact_id WHERE q.number LIKE ?1 OR c.name LIKE ?1 ORDER BY q.created_at DESC LIMIT 8",
    invoice: "SELECT i.id FROM invoices i JOIN contacts c ON c.id = i.contact_id WHERE i.number LIKE ?1 OR c.name LIKE ?1 ORDER BY COALESCE(i.issued_at, i.created_at) DESC LIMIT 8",
    page: "SELECT id FROM content_entries WHERE status <> 'archived' AND (title LIKE ?1 OR slug LIKE ?1) ORDER BY updated_at DESC LIMIT 8",
  };

  it("still has every result, however many records match", async () => {
    const lines = [{ description: "Darbas", quantity: 1, unit: "h", unitPriceCents: 1000, vatRateBps: 2100 }];
    // The later half matches only without accents, and starts with the query.
    for (const [index, name] of [...Array<string>(9).fill("Medinis kubas UAB"), ...Array<string>(9).fill("Kūbas, uab")].entries()) {
      const contact = await post("/api/crm/contacts", { name: `${name} ${index}` });
      await post("/api/crm/leads", { name: `${name} ${index}` });
      await post("/api/crm/deals", { contactId: contact.id, title: `${name} ${index}` });
      await post("/api/catalog/products", { name: `${index < 9 ? "Žalias" : ""} ${name} ${index}`, sku: `KUB-${index}` });
      await post("/api/quotes", { contactId: contact.id, lines });
      await post("/api/invoices", { contactId: contact.id, lines });
      await post("/api/content/entries", { type: "page", title: `${name} ${index}` });
    }
    // One second apart, so that "newest" has one answer.
    for (const [table, column] of [["contacts", "updated_at"], ["leads", "updated_at"], ["quotes", "created_at"], ["invoices", "created_at"], ["content_entries", "updated_at"]])
      await t.db.prepare(`UPDATE ${table} SET ${column} = strftime('%Y-%m-%dT%H:%M:%fZ', '2026-01-01', '+' || rowid || ' seconds')`).run();

    for (const q of ["kubas", "UAB", "kub", "Kūbas", "medinis kubas"]) {
      const { items } = await json<SearchResponse>(await search("/api/search", q));
      const found = new Set(items.map((item) => item.id));
      for (const [type, sql] of Object.entries(BEFORE)) {
        const { results } = await t.db.prepare(sql).bind(`%${q}%`).all<{ id: string }>();
        if (q !== "Kūbas") expect(results.length, `${type} ${q}`).toBeGreaterThan(4);
        expect(results.filter(({ id }) => !found.has(id)), `${type} ${q}`).toEqual([]);
      }
      expect(items.filter((item) => item.type === "deal").length, q).toBeGreaterThan(0);
    }
  });
});

describe("any text is safe to search for", () => {
  it.each([...LISTS, "/api/search"])("%s takes any text up to the limit", async (path) => {
    for (const q of ODD) {
      const response = await search(path, q);
      expect(response.status, JSON.stringify(q)).toBe(200);
      // Global search answers 200 when a module fails, and names it.
      expect((await json<Partial<SearchResponse>>(response)).failed ?? [], JSON.stringify(q)).toEqual([]);
    }
  });

  it("refuses a longer text in lists and cuts it in global search", async () => {
    const long = `savarza ${"ž".repeat(SEARCH_MAX)}`;
    for (const path of LISTS) {
      const refused = await search(path, long);
      expect(refused.status, path).toBe(422);
      expect((await json<{ error: { issues: Record<string, string> } }>(refused)).error.issues, path).toHaveProperty("q");
    }
    expect((await search("/api/search", long)).status).toBe(200);
  });

  it("is the same for every tool with a query", async () => {
    const { tools } = await mcp<{ tools: Array<{ name: string; inputSchema: { properties?: Record<string, { maxLength?: number; description?: string }> } }> }>("tools/list");
    const searching = tools.filter((tool) => tool.inputSchema.properties?.query);
    expect(searching.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(["core_search", "catalog_list_products", "content_list_entries", "crm_list_contacts", "crm_list_leads", "invoices_list", "quotes_list"]),
    );
    for (const { name, inputSchema } of searching) {
      expect(inputSchema.properties!.query, name).toMatchObject({ maxLength: SEARCH_MAX, description: expect.stringContaining("any order") });
      const refused = await callTool(name, { query: "ž".repeat(SEARCH_MAX + 1) });
      expect(refused.isError, name).toBe(true);
      expect(refused.content[0].text, name).toContain(TOO_LONG);
      // JSON can carry half of a surrogate pair, a URL cannot.
      for (const query of [...ODD, "\ud800x"]) expect((await callTool(name, { query })).isError ?? false, `${name} ${JSON.stringify(query)}`).toBe(name === "core_search" && query.length < 2);
    }
  });
});

describe("search_text", () => {
  it("is written by every service", () => expectSearchText(t.db));

  const contact = { name: "Senas", email: "senas@test.lt", phone: "+370 600 00000" };
  const EDITS: Array<[what: string, path: string, input: Record<string, unknown>, service: (ctx: ModuleContext, id: string, edit: never) => Promise<unknown>, edit: Record<string, unknown>, between: Record<string, unknown>, after?: Record<string, unknown>]> = [
    ["notes and a contact's name", "/api/crm/contacts", contact, updateContact, { notes: "x" }, { name: "Naujas" }],
    ["a contact's phone and name", "/api/crm/contacts", contact, updateContact, { phone: "+370 655 55555" }, { name: "Naujas" }],
    ["a contact's name and company", "/api/crm/contacts", contact, updateContact, { name: "Naujas" }, { companyName: "Šaltinis" }],
    ["a lead's message and name", "/api/crm/leads", contact, updateLead, { message: "x" }, { name: "Naujas" }],
    ["a lead's email and name", "/api/crm/leads", contact, updateLead, { email: "naujas@test.lt" }, { name: "Naujas" }],
    ["a deal's value and title", "/api/crm/deals", { title: "Senas" }, updateDeal, { valueCents: 500 }, { title: "Naujas" }],
    ["a product's unit and name", "/api/catalog/products", { name: "Senas", sku: "KRT-1" }, updateProduct, { unit: "kg" }, { name: "Naujas" }],
    ["a product's SKU and name", "/api/catalog/products", { name: "Senas", sku: "KRT-2" }, updateProduct, { sku: "KRT-3" }, { name: "Naujas" }],
    ["a page's summary and title", "/api/content/entries", { type: "page", title: "Senas" }, updateEntry, { summary: "x" }, { title: "Naujas" }],
    ["a page's address and title", "/api/content/entries", { type: "page", title: "Senas" }, updateEntry, { slug: "kitas-adresas" }, { title: "Naujas" }],
    // A form that sends every field does not undo the rename.
    ["a form with the old name and a new SKU", "/api/catalog/products", { name: "Senas", sku: "KRT-4" }, updateProduct, { name: "Senas", sku: "KRT-5" }, { name: "Naujas" }, { name: "Naujas", sku: "KRT-5" }],
    ["a form with the old title and a new address", "/api/content/entries", { type: "page", title: "Senas" }, updateEntry, { title: "Senas", slug: "trecias-adresas" }, { title: "Naujas" }, { title: "Naujas", slug: "trecias-adresas" }],
  ];
  it.each(EDITS)("fits the record when two people change %s at once", async (_what, path, input, service, edit, between, after = { ...edit, ...between }) => {
    const user = await t.db.prepare("SELECT id, email, name, role FROM users WHERE role = 'owner'").first<{ id: string; email: string; name: string; role: "owner" }>();
    const ctx = createModuleContext({ env: t.env, user: { ...user!, via: "session" }, modules: serverModules });
    const contactId = (await json<{ items: Item[] }>(await search("/api/crm/contacts", ""))).items[0].id;
    const { id } = await post(path, path.endsWith("deals") ? { ...input, contactId } : input);
    const other = () => t.request(`${path}/${id}`, { method: "PATCH", cookie: owner, json: between }).then((response) => expect(response.status).toBe(200));
    expect(await service(raceBeforeWrite(ctx, other), id, edit as never)).toMatchObject(after);
    await expectSearchText(t.db);
  });

  it("can be saved again whatever the name holds", async () => {
    for (const name of ["a\u0000b", "\ud800x", "e\u0301 ´", "İ", "\"'\\"]) {
      const { id } = await post("/api/crm/contacts", { name });
      const saved = await t.request(`/api/crm/contacts/${id}`, { method: "PATCH", cookie: owner, json: { phone: "+370 1" } });
      expect(saved.status, JSON.stringify(name)).toBe(200);
      await t.db.prepare("DELETE FROM contacts WHERE id = ?").bind(id).run();
    }
  });

  it("is filled for records that were there before the column", async () => {
    const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: { DB: "before-search" } });
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    const run = (statements: string[]) => db.batch(statements.map((sql) => db.prepare(sql)));
    await run(migrationStatements((file) => file < "0011"));
    await run([
      `INSERT INTO products (id, sku, slug, name) VALUES ('prd_1', 'SV-40', 'savarza', 'Sąvarža 2 m²'), ('prd_2', 'ABC', 'abc', 'A to Z ${SQL_LETTERS}')`,
      `INSERT INTO contacts (id, name, email, company_name, phone) VALUES ('ct_1', 'Ąžuolo Baldai', 'Labas@Azuolas.test', 'Łódź Möbel', '(+370) 611-11.111'), ('ct_2', 'Dvořák Волга', '', '', '')`,
      "INSERT INTO leads (id, name, company, phone) VALUES ('ld_1', 'Øyvind Þór', 'Strauß', '8 622/33444')",
      "INSERT INTO deals (id, contact_id, title) VALUES ('dl_1', 'ct_1', 'Čiužinių Užsakymas')",
      "INSERT INTO quotes (id, number, contact_id, issue_date, valid_until, currency) VALUES ('qt_1', 'Q-2026-0001', 'ct_2', '2026-01-01', '2026-01-31', 'EUR')",
      `INSERT INTO invoices (id, number, contact_id, status, buyer, currency) VALUES ('inv_1', 'SĄS-2026-0001', 'ct_1', 'issued', '{"name":"Ąžuolas, UAB"}', 'EUR'), ('inv_2', NULL, 'ct_1', 'draft', NULL, 'EUR')`,
      "INSERT INTO content_entries (id, type, slug, title) VALUES ('cnt_1', 'page', 'apie-mus', 'Apie Mūsų Œuvre')",
    ]);
    await run(migrationStatements((file) => file.startsWith("0011")));

    const dvorak = { name: "Dvořák Волга" };
    const found = async (q: string, text: string, from: string) => {
      const query = textSearch(q, text);
      return (await db.prepare(`SELECT 1 FROM ${from} WHERE ${query.where}`).bind(...query.params).all()).results.length;
    };
    // SQL cannot fold ř or Cyrillic: the record is found as typed, and folded like any other once it is saved.
    for (const typed of ["Dvořák", "dvořák волга", "Волга"]) expect(await found(typed, "search_text", "contacts"), typed).toBe(typed === "dvořák волга" ? 0 : 1);
    await db.prepare("UPDATE contacts SET search_text = ? WHERE id = 'ct_2'").bind(searchText(dvorak.name, "", "", "", "")).run();
    for (const typed of ["dvorak", "Dvořák", "волга", "ВОЛГА dvořák"]) expect(await found(typed, "search_text", "contacts"), typed).toBe(1);
    await expectSearchText(db);
    await mf.dispose();
  });

  it("is filled for the demo data", async () => {
    const demo = await createTestApp({ env: { DEMO_MODE: "1", APP_ENV: "demo", ADMIN_EMAILS: "" } });
    await resetDemoData(demo.db);
    await expectSearchText(demo.db);
    // Also in the tables of modules added since: npm run module:new gives them their lines in the last seed file.
    const { results: tables } = await demo.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%search_text%'").all<{ name: string }>();
    expect(tables.length).toBeGreaterThanOrEqual(RECORDS.length);
    for (const { name } of tables) {
      const drafts = name === "invoices" ? " AND number IS NOT NULL" : "";
      expect((await demo.db.prepare(`SELECT COUNT(*) AS n FROM ${name} WHERE search_text = ''${drafts}`).first<{ n: number }>())!.n, name).toBe(0);
    }
    // The seed folds every letter the migration does, also when it runs on its own.
    await demo.db.prepare("INSERT INTO products (id, sku, slug, name) VALUES ('prd_1', 'ABC', 'abc', ?)").bind(`A to Z ${SQL_LETTERS}`).run();
    await demo.db.batch(splitSql(readFileSync("seed/99_search_text.sql", "utf8")).map((sql) => demo.db.prepare(sql)));
    await expectSearchText(demo.db);
    await demo.dispose();
  });

  it("is never searched with a LIKE pattern, which D1 refuses over 50 bytes", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/u.test(file));
    expect(files.filter((file) => /\b(LIKE|GLOB) \?/u.test(readFileSync(`src/${file}`, "utf8")))).toEqual([]);
  });

  it("folds the same letters in SQL and in the query", () => {
    for (const letter of SQL_LETTERS) expect(foldLikeSql(letter), letter).toBe(foldText(letter));
    expect(foldLikeSql("DVOŘÁK")).toBe("dvoŘak");
    expect(foldText("  Dvořák\u00a0\tStraße ŒUVRE İĦ №5 m² ")).toBe("dvorak strasse oeuvre ih no5 m2");
  });
});
