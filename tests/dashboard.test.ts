import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { dashboardTemplates, layoutFromTemplate, type AvailableCards, type DashboardTemplate } from "@/app/dashboard/templates";
import { serverModules } from "@/modules/server";
import type { ServerModule } from "@/modules/types.server";
import type { MetricsResponse, SearchResponse } from "@/shared/api";
import { addUser, createTestApp, json, type TestApp } from "./helpers";

// A module whose search and one of its metrics fail on demand (no real module does).
const probe = { down: true };
const probeModule: ServerModule = {
  id: "probe",
  name: "Probe",
  description: "Test-only metrics and search.",
  metrics: [
    { key: "probe.steady", label: "Steady", description: "Always works.", format: "number", compute: async () => ({ value: 7 }) },
    {
      key: "probe.shaky",
      label: "Shaky",
      description: "Throws while the probe is down.",
      format: "money",
      minRole: "admin",
      // Throws before it returns a promise, the harder case.
      compute: () => {
        if (probe.down) throw new Error("no such table: probe_numbers");
        return Promise.resolve({ value: 100 });
      },
    },
  ],
  search: async () => {
    if (probe.down) throw new Error("no such table: probe_records");
    return [{ module: "probe", type: "record", id: "prb_1", title: "Probe record", href: "/app" }];
  },
};

describe("numbers and search when one module fails", () => {
  let t: TestApp;
  let owner: string;
  const logged = vi.spyOn(console, "error");

  beforeAll(async () => {
    t = await createTestApp({ modules: [...serverModules, probeModule] });
    owner = await t.signIn();
    const created = await t.request("/api/crm/contacts", { method: "POST", cookie: owner, json: { name: "Rasa Probaitė", email: "rasa@example.com" } });
    expect(created.status).toBe(201);
  });
  beforeEach(() => {
    probe.down = true;
    logged.mockReset().mockImplementation(() => undefined);
  });
  afterAll(async () => {
    logged.mockRestore();
    await t.dispose();
  });

  const metrics = async (cookie: string, query = "") => {
    const response = await t.request(`/api/metrics${query}`, { cookie });
    expect(response.status).toBe(200);
    return json<MetricsResponse>(response);
  };
  const search = async (term: string) => {
    const response = await t.request(`/api/search?q=${encodeURIComponent(term)}`, { cookie: owner });
    expect(response.status).toBe(200);
    return json<SearchResponse>(response);
  };

  it("returns every number that works and names the one that failed", async () => {
    const body = await metrics(owner);
    expect(body.failed).toEqual([{ key: "probe.shaky", label: "Shaky" }]);
    expect(body.items).toContainEqual({ key: "probe.steady", label: "Steady", format: "number", value: 7 });
    // Everything else on offer has a value, and the failed one can still be put on a card.
    expect(body.items.map((item) => item.key)).toEqual(body.available.map((item) => item.key).filter((key) => key !== "probe.shaky"));
    expect(body.available.map((item) => item.key)).toEqual(expect.arrayContaining(["crm.open_pipeline_value", "probe.shaky"]));
  });

  it("keeps the cause in the log and out of the answer", async () => {
    const answers = JSON.stringify([await metrics(owner), await search("Rasa")]);
    expect(answers).not.toContain("no such table");
    expect(logged).toHaveBeenCalledWith("[core] metric probe.shaky failed", expect.objectContaining({ message: "no such table: probe_numbers" }));
    expect(logged).toHaveBeenCalledWith("[core] probe search failed", expect.objectContaining({ message: "no such table: probe_records" }));
  });

  it("computes only the numbers asked for", async () => {
    expect(await metrics(owner, "?keys=probe.steady")).toMatchObject({ items: [{ key: "probe.steady" }], failed: [] });
    expect(await metrics(owner, "?keys=probe.shaky")).toMatchObject({ items: [], failed: [{ key: "probe.shaky" }] });
  });

  it("does not name a number the person may not see", async () => {
    await addUser(t, "member@example.com", "member");
    const body = await metrics(await t.signIn("member@example.com"));
    expect(body.failed).toEqual([]);
    expect(body.available.map((item) => item.key)).not.toContain("probe.shaky");
  });

  it("returns the records other modules found and names the module that could not be searched", async () => {
    const body = await search("Probaitė");
    expect(body.items).toEqual([expect.objectContaining({ module: "crm", title: "Rasa Probaitė" })]);
    expect(body.failed).toEqual([{ module: "probe", name: "Probe" }]);
  });

  it("has nothing to report when every module answers", async () => {
    probe.down = false;
    expect((await metrics(owner)).failed).toEqual([]);
    const body = await search("Probaitė");
    expect(body.items.map((item) => item.module).sort()).toEqual(["crm", "probe"]);
    expect(body.failed).toEqual([]);
    expect(await search("x")).toEqual({ items: [], failed: [] });
    expect(logged).not.toHaveBeenCalled();
  });

  it("tells agents the same through MCP", async () => {
    const token = await t.createToken(owner, "admin");
    const call = async <T>(name: string, args: Record<string, unknown>) => {
      const response = await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
      const { result } = await json<{ result: { isError?: boolean; structuredContent: T } }>(response);
      expect(result.isError ?? false).toBe(false);
      return result.structuredContent;
    };
    const numbers = await call<MetricsResponse>("core_metrics", { keys: ["probe.steady", "probe.shaky"] });
    expect(numbers).toEqual({ items: [{ key: "probe.steady", label: "Steady", format: "number", value: 7 }], failed: [{ key: "probe.shaky", label: "Shaky" }] });
    const found = await call<SearchResponse>("core_search", { query: "Probaitė" });
    expect(found.items).toEqual([expect.objectContaining({ module: "crm" })]);
    expect(found.failed).toEqual([{ module: "probe", name: "Probe" }]);
  });
});

describe("dashboard templates", () => {
  const size = { w: 1, h: 1 } as const;
  const example: DashboardTemplate = {
    id: "example",
    name: "Example",
    description: "Cards of core and two modules.",
    widgets: [
      { type: "core.note", size, config: { text: "Hello" } },
      { type: "core.metric", size, config: { metric: "invoices.outstanding" } },
      { type: "core.metric", size, config: { metric: "crm.open_leads" } },
      { type: "invoices.overdue", size },
      { type: "crm.pipeline", size },
    ],
  };
  const everything: AvailableCards = { types: new Set(["core.note", "core.metric", "invoices.overdue", "crm.pipeline"]), modules: new Set(["invoices", "crm"]) };
  const ids = (available: AvailableCards) => layoutFromTemplate(example, available).widgets.map((widget) => widget.id);

  it("gives a card the same id every time", () => {
    expect(ids(everything)).toEqual(["example-1", "example-2", "example-3", "example-4", "example-5"]);
    expect(layoutFromTemplate(example, everything)).toEqual(layoutFromTemplate(example, everything));
    expect(layoutFromTemplate(example, everything).widgets[0]).toEqual({ id: "example-1", type: "core.note", size, config: { text: "Hello" } });
  });

  it("leaves out the cards of a module that is off, its KPI cards too, before any number has loaded", () => {
    expect(ids({ types: new Set(["core.note", "core.metric", "crm.pipeline"]), modules: new Set(["crm"]) })).toEqual(["example-1", "example-3", "example-5"]);
  });

  it("leaves out the numbers this person may not see once they have loaded", () => {
    expect(ids({ ...everything, metrics: new Set(["crm.open_leads"]) })).toEqual(["example-1", "example-3", "example-4", "example-5"]);
  });

  it.each(dashboardTemplates)("$id: every KPI card shows a number that exists", (template) => {
    const modules = new Set(serverModules.map((module) => module.id));
    const metrics = new Set(serverModules.flatMap((module) => module.metrics ?? []).map((metric) => metric.key));
    const types = new Set(["core.metric"]);
    expect(layoutFromTemplate(template, { types, modules, metrics })).toEqual(layoutFromTemplate(template, { types, modules }));
  });
});
