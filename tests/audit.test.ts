import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serverModules } from "@/modules/server";
import type { ServerModule } from "@/modules/types.server";
import type { AuditItem } from "@/shared/audit";
import { createModuleContext } from "@/worker/context";
import { processDeliveries } from "@/worker/events/process";
import { addUser, createTestApp, json, type TestApp } from "./helpers";

/** Fails while `broken` is on, then writes an audit entry of its own. */
let broken = false;
/** The user each reaction ran as. */
const seen: Array<string | null> = [];
const probe: ServerModule = {
  id: "probe",
  name: "Probe",
  description: "Test only.",
  events: {
    "lead.created": async ({ leadId }, ctx) => {
      if (broken) throw new Error("down");
      seen.push(ctx.user?.id ?? null);
      await ctx.audit({ action: "probe.reacted", entityType: "lead", entityId: leadId, summary: "Reacted" });
    },
  },
};

let t: TestApp;
let owner: string;
let token: string;
let tokenId: string;

beforeAll(async () => {
  t = await createTestApp({ modules: [...serverModules, probe] });
  owner = await t.signIn();
  const created = await json<{ id: string; token: string }>(await t.request("/api/api-tokens", { method: "POST", cookie: owner, json: { name: "Claude on my laptop", role: "admin" } }));
  ({ token, id: tokenId } = created);
});
afterAll(() => t.dispose());

const audit = async (query = "") => (await json<{ items: AuditItem[] }>(await t.request(`/api/audit?limit=200${query}`, { cookie: owner }))).items;
const of = async (entityId: string, action: string) => (await audit(`&entityId=${entityId}`)).find((item) => item.action === action)!;
const callTool = async (name: string, args: object = {}, as = token) =>
  (await json<{ result: { isError?: boolean; structuredContent: Record<string, unknown> } }>(await t.request("/mcp", { method: "POST", token: as, json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } }))).result;
const contact = async (init: { cookie?: string; token?: string }) => (await json<{ id: string }>(await t.request("/api/crm/contacts", { method: "POST", ...init, json: { name: "Rasa" } }))).id;

async function retryNow() {
  await t.db.prepare("UPDATE event_deliveries SET next_attempt_at = '2026-01-01T00:00:00.000Z' WHERE status = 'pending'").run();
  return processDeliveries(t.env, [...serverModules, probe]);
}

describe("every change says who, with which token and through what", () => {
  it("tells an agent from the person whose token it uses", async () => {
    expect(await of(await contact({ cookie: owner }), "contact.created")).toMatchObject({ actor: "owner", channel: "dashboard", token: null });
    expect(await of(await contact({ token }), "contact.created")).toMatchObject({ actor: "owner", channel: "api", token: { id: tokenId, name: "Claude on my laptop" } });
    const { structuredContent } = await callTool("crm_create_contact", { name: "Jonas" });
    expect(await of(String(structuredContent.id), "contact.created")).toMatchObject({ actor: "owner", channel: "mcp", token: { id: tokenId, name: "Claude on my laptop" } });
  });

  it("names a visitor as one", async () => {
    await t.request("/api/public/crm/inquiries", { method: "POST", json: { name: "Rasa", email: "rasa@example.com", message: "Hello" } });
    await t.settle();
    const lead = (await t.db.prepare("SELECT id FROM leads WHERE email = 'rasa@example.com'").first<{ id: string }>())!;
    const entries = await audit(`&entityId=${lead.id}`);
    expect(entries.map((item) => item.action)).toEqual(expect.arrayContaining(["lead.created", "probe.reacted"]));
    for (const entry of entries) expect(entry).toMatchObject({ actor: "Public", actorId: null, channel: "public", token: null });
  });

  it("does not mistake a colleague on the website for the admin panel or for a visitor", async () => {
    await t.request("/api/public/crm/inquiries", { method: "POST", cookie: owner, json: { name: "Trying it", email: "try@example.com", message: "Hello" } });
    await t.settle();
    const lead = (await t.db.prepare("SELECT id FROM leads WHERE email = 'try@example.com'").first<{ id: string }>())!;
    expect(await of(lead.id, "lead.created")).toMatchObject({ actor: "owner", channel: "public", token: null });
    expect((await audit("&by=visitors")).map((item) => item.entityId)).not.toContain(lead.id);
    expect((await audit("&by=people")).map((item) => item.entityId)).toContain(lead.id);
  });

  it("gives what follows in another module the same author, also when it is retried later", async () => {
    broken = true;
    const lead = await callTool("crm_create_lead", { name: "Ona", email: "ona@example.com" });
    const leadId = String((lead.structuredContent.lead as { id: string } | undefined)?.id ?? lead.structuredContent.id);
    expect((await audit(`&entityId=${leadId}`)).map((item) => item.action)).not.toContain("probe.reacted");
    broken = false;
    // The token is revoked before the retry: the entry still names it.
    await t.request(`/api/api-tokens/${tokenId}`, { method: "DELETE", cookie: owner });
    expect(await retryNow()).toMatchObject({ failed: 0 });
    expect(await of(leadId, "probe.reacted")).toMatchObject({ actor: "owner", channel: "mcp", token: { id: tokenId, name: "Claude on my laptop" } });
    ({ token, id: tokenId } = await json<{ id: string; token: string }>(await t.request("/api/api-tokens", { method: "POST", cookie: owner, json: { name: "Second agent", role: "admin" } })));
  });

  it("still names them when the person was disabled before the retry", async () => {
    await addUser(t, "leaver@example.com", "admin");
    const leaving = await t.createToken(await t.signIn("leaver@example.com"), "admin");
    broken = true;
    const { id } = (await callTool("crm_create_lead", { name: "Late", email: "late@example.com" }, leaving)).structuredContent as { id: string };
    broken = false;
    await t.db.prepare("UPDATE users SET status = 'disabled' WHERE email = 'leaver@example.com'").run();
    await retryNow();
    expect(await of(id, "probe.reacted")).toMatchObject({ actorId: "usr_leaver@example.com", channel: "mcp", token: { name: expect.any(String) as string } });
    // Named, but with no more rights than before.
    expect(seen.at(-1)).toBeNull();
  });

  it("does not guess for a reaction that was recorded before this, and knows the system from a visitor", async () => {
    await t.db.prepare("INSERT INTO event_deliveries (id, event, module_id, payload, actor_id, actor_role, actor_via, next_attempt_at) VALUES ('evd_old', 'lead.created', 'probe', '{\"leadId\":\"ld_old\",\"source\":\"import\"}', 'usr_owner', 'member', 'token', '2026-01-01T00:00:00.000Z')").run();
    await retryNow();
    expect(await of("ld_old", "probe.reacted")).toMatchObject({ actorId: "usr_owner", channel: null, token: null });
    await createModuleContext({ env: t.env, user: null, modules: serverModules }).audit({ action: "report.sent", entityType: "report", entityId: "rep_1", summary: "Sent the weekly report" });
    expect(await of("rep_1", "report.sent")).toMatchObject({ actor: "System", actorId: null, channel: "system" });
  });

  it("covers an entry that is saved together with its change, such as a sent quote", async () => {
    const customer = (await callTool("crm_create_contact", { name: "Baltic Build", email: "orders@balticbuild.test" })).structuredContent as { id: string };
    const quote = (await callTool("quotes_create", { contactId: customer.id, lines: [{ description: "Work", quantity: 1, unitPriceCents: 10000, vatRateBps: 2100 }] })).structuredContent as { id: string };
    await callTool("quotes_send", { quoteId: quote.id });
    expect(await of(quote.id, "quote.sent")).toMatchObject({ actor: "owner", channel: "mcp", token: { id: tokenId, name: "Second agent" } });
  });

  it("covers the deal that a quote moves", async () => {
    const contactId = await contact({ cookie: owner });
    const deal = (await callTool("crm_create_deal", { contactId, title: "Terrace" })).structuredContent as { id: string };
    const quote = (await callTool("quotes_create", { contactId, dealId: deal.id, lines: [{ description: "Work", quantity: 1, unitPriceCents: 10000, vatRateBps: 2100 }] })).structuredContent as { id: string; number: string };
    const ctx = createModuleContext({ env: t.env, user: null, channel: "public", modules: serverModules });
    const accepted = { quoteId: quote.id, contactId, dealId: deal.id, number: quote.number, totalCents: 12100, currency: "EUR" };
    await ctx.emit("quote.accepted", accepted as never);
    // The same event again changes nothing, so it says nothing.
    await ctx.emit("quote.accepted", accepted as never);
    const moves = (await audit(`&entityId=${deal.id}`)).filter((item) => item.action === "deal.stage_changed");
    expect(moves).toEqual([expect.objectContaining({ actor: "Public", channel: "public", summary: expect.stringMatching(/^Terrace: .+ → Won \(quote Q-.+ accepted\)$/u) as string })]);
  });
});

describe("reading the audit log", () => {
  it("filters by who, by token and by time", async () => {
    await contact({ token });
    await contact({ cookie: owner });
    // An entry from before channels were recorded.
    await t.db.prepare("INSERT INTO audit_log (id, actor_id, actor_label, action, entity_type, summary, created_at) VALUES ('aud_old', 'usr_x', 'Someone', 'contact.created', 'contact', 'Old', '2026-01-01T00:00:00.000Z')").run();

    const [everyone, people, agents, visitors, system] = await Promise.all(["", "&by=people", "&by=agents", "&by=visitors", "&by=system"].map((query) => audit(query)));
    expect(people!.length && agents!.length && visitors!.length && system!.length).toBeTruthy();
    expect(people!.every((item) => item.actorId && !item.token)).toBe(true);
    expect(agents!.every((item) => item.token && ["api", "mcp"].includes(item.channel!))).toBe(true);
    expect(visitors!.every((item) => item.actor === "Public")).toBe(true);
    // Every entry is in one group, except those from before, which nobody can place: this one and the old reaction.
    expect(everyone!.length).toBe(people!.length + agents!.length + visitors!.length + system!.length + 2);
    expect(everyone!.find((item) => item.id === "aud_old")).toMatchObject({ actor: "Someone", channel: null, token: null });

    const one = await audit(`&tokenId=${tokenId}`);
    expect(new Set(one.map((item) => item.token?.name))).toEqual(new Set(["Second agent"]));
    // Any offset: 02:00 in Vilnius (+02:00) is midnight UTC.
    expect((await audit("&since=2026-01-01T02:00:00%2B02:00")).some((item) => item.id === "aud_old")).toBe(true);
    expect((await audit("&since=2026-01-01T02:00:01%2B02:00")).some((item) => item.id === "aud_old")).toBe(false);
    // Page by page gives the same as all at once.
    const paged: string[] = [];
    for (let query = "limit=7"; query; ) {
      const { items, hasMore } = await json<{ items: AuditItem[]; hasMore: boolean }>(await t.request(`/api/audit?${query}`, { cookie: owner }));
      paged.push(...items.map((item) => item.id));
      query = hasMore ? `limit=7&before=${items.at(-1)!.id}` : "";
    }
    expect(paged).toEqual(everyone!.map((item) => item.id));
    expect((await t.request("/api/audit?by=robots", { cookie: owner })).status).toBe(422);
  });

  it("is there for agents with an admin's token, and for nobody below", async () => {
    const own = (await callTool("core_whoami")).structuredContent.user as { token: { id: string } };
    expect(own.token.id).toBe(tokenId);
    const { structuredContent } = await callTool("core_list_audit_log", { tokenId: own.token.id, limit: 1 });
    expect(structuredContent.items).toEqual([expect.objectContaining({ actor: "owner", token: { id: tokenId, name: "Second agent" } })]);
    await addUser(t, "member@example.com", "member");
    const member = await t.signIn("member@example.com");
    expect((await t.request("/api/audit", { cookie: member })).status).toBe(403);
    expect((await callTool("core_list_audit_log", {}, await t.createToken(member))).isError).toBe(true);
  });
});
