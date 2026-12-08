import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SistemeleEvents } from "@/modules/events";
import { serverModules } from "@/modules/server";
import type { ModuleContext, ServerModule } from "@/modules/types.server";
import type { SessionUser } from "@/shared/auth";
import { createModuleContext } from "@/worker/context";
import { MAX_ATTEMPTS } from "@/worker/events/deliveries";
import { processDeliveries } from "@/worker/events/process";
import { addUser, createTestApp, json, type TestApp } from "./helpers";

// A module that reacts to lead.created (no real module does) and fails on demand.
const probe = {
  failuresLeft: 0,
  seen: [] as Array<{ leadId: string; userId: string | null }>,
};
const probeModule: ServerModule = {
  id: "probe",
  name: "Probe",
  description: "Test-only event handler.",
  events: {
    async "lead.created"({ leadId }, ctx: ModuleContext) {
      if (probe.failuresLeft > 0) {
        probe.failuresLeft--;
        throw new Error(`Probe is down (${leadId})`);
      }
      probe.seen.push({ leadId, userId: ctx.user?.id ?? null });
    },
  },
};

let t: TestApp;
let owner: string;
let ownerUser: SessionUser;

beforeAll(async () => {
  t = await createTestApp({ modules: [...serverModules, probeModule] });
  owner = await t.signIn();
  const row = await t.db.prepare("SELECT id, email, name, role FROM users WHERE email = 'owner@example.com'").first<Omit<SessionUser, "via">>();
  ownerUser = { ...row!, via: "session" };
});
afterAll(() => t.dispose());
beforeEach(async () => {
  probe.failuresLeft = 0;
  probe.seen = [];
  await t.db.prepare("DELETE FROM event_deliveries").run();
});

const modules = () => [...serverModules, probeModule];
const emit = (leadId: string) =>
  createModuleContext({ env: t.env, user: ownerUser, modules: modules() }).emit("lead.created", { leadId, source: "test" } satisfies SistemeleEvents["lead.created"]);
const rows = () =>
  t.db
    .prepare("SELECT payload, status, attempts, last_error AS lastError FROM event_deliveries WHERE module_id = 'probe' ORDER BY id")
    .all<{ payload: string; status: string; attempts: number; lastError: string | null }>()
    .then((result) => result.results);
const makeDue = () => t.db.prepare("UPDATE event_deliveries SET next_attempt_at = '2000-01-01T00:00:00.000Z' WHERE status = 'pending'").run();
const retryAll = () => processDeliveries(t.env, modules());

describe("event deliveries", () => {
  it("records a delivery and runs the handler in the request", async () => {
    await emit("ld_ok");
    expect(probe.seen).toEqual([{ leadId: "ld_ok", userId: ownerUser.id }]);
    expect(await rows()).toEqual([expect.objectContaining({ status: "done", attempts: 1, lastError: null })]);
  });

  it("keeps a failed delivery and retries it from the cron, as the same person", async () => {
    probe.failuresLeft = 1;
    await emit("ld_retry");
    expect(probe.seen).toEqual([]);
    expect(await rows()).toEqual([expect.objectContaining({ status: "pending", attempts: 1, lastError: "Probe is down (ld_retry)" })]);
    const audited = await t.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'event.failed' AND summary LIKE 'probe %'").first<{ n: number }>();
    expect(audited?.n).toBeGreaterThan(0);

    // Not due yet: the backoff holds it.
    expect(await retryAll()).toEqual({ delivered: 0, failed: 0 });

    await makeDue();
    expect(await retryAll()).toEqual({ delivered: 1, failed: 0 });
    expect(probe.seen).toEqual([{ leadId: "ld_retry", userId: ownerUser.id }]);
    expect(await rows()).toEqual([expect.objectContaining({ status: "done", attempts: 2, lastError: null })]);
  });

  it("delivers in order per module: later events wait behind a failing one", async () => {
    probe.failuresLeft = 1;
    await emit("ld_first");
    await emit("ld_second");
    // ld_second is not run in the request: ld_first is still waiting.
    expect(probe.seen).toEqual([]);

    await makeDue();
    await retryAll();
    expect(probe.seen.map((call) => call.leadId)).toEqual(["ld_first", "ld_second"]);
    expect((await rows()).map((row) => row.status)).toEqual(["done", "done"]);
  });

  it("gives up after the last attempt, lists it for admins and retries it on request", async () => {
    probe.failuresLeft = MAX_ATTEMPTS;
    await emit("ld_stuck");
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      await makeDue();
      await retryAll();
    }
    expect(await rows()).toEqual([expect.objectContaining({ status: "failed", attempts: MAX_ATTEMPTS })]);
    const gaveUp = await t.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'event.gave_up'").first<{ n: number }>();
    expect(gaveUp?.n).toBe(1);
    // A failed delivery does not hold back the module's next events.
    await emit("ld_after");
    expect(probe.seen.map((call) => call.leadId)).toEqual(["ld_after"]);

    const listed = await json<{ items: Array<{ id: string; status: string; event: string; moduleId: string; payload: unknown }>; counts: { failed: number; retrying: number } }>(
      await t.request("/api/events", { cookie: owner }),
    );
    expect(listed.counts).toEqual({ failed: 1, retrying: 0 });
    expect(listed.items).toEqual([expect.objectContaining({ status: "failed", event: "lead.created", moduleId: "probe", payload: { leadId: "ld_stuck", source: "test" } })]);
    expect(listed.items[0]).not.toHaveProperty("actorId");

    await addUser(t, "member-events@example.com", "member");
    const member = await t.signIn("member-events@example.com");
    expect((await t.request("/api/events", { cookie: member })).status).toBe(403);
    expect((await t.request(`/api/events/${listed.items[0].id}/retry`, { method: "POST", cookie: member })).status).toBe(403);

    const retried = await json<{ delivery: { status: string; attempts: number } }>(await t.request(`/api/events/${listed.items[0].id}/retry`, { method: "POST", cookie: owner }));
    expect(retried.delivery).toEqual(expect.objectContaining({ status: "done", attempts: 1 }));
    expect(probe.seen.map((call) => call.leadId)).toEqual(["ld_after", "ld_stuck"]);
    expect((await t.request(`/api/events/${listed.items[0].id}/retry`, { method: "POST", cookie: owner })).status).toBe(409);
  });

  it("lets agents list and retry deliveries over MCP", async () => {
    probe.failuresLeft = 1;
    await emit("ld_mcp");
    const token = await t.createToken(owner, "admin");
    const call = async (name: string, args: Record<string, unknown>) =>
      json<{ result: { structuredContent: Record<string, unknown> } }>(
        await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } }),
      );
    const listed = (await call("core_list_event_deliveries", {})).result.structuredContent as { items: Array<{ id: string }>; counts: { retrying: number } };
    expect(listed.counts.retrying).toBe(1);
    const retried = (await call("core_retry_event_delivery", { id: listed.items[0].id })).result.structuredContent as { delivery: { status: string } };
    expect(retried.delivery.status).toBe("done");
  });

  it("prunes delivered rows after 30 days", async () => {
    await emit("ld_old");
    await t.db.prepare("UPDATE event_deliveries SET delivered_at = '2000-01-01T00:00:00.000Z'").run();
    await retryAll();
    expect(await rows()).toEqual([]);
  });
});
