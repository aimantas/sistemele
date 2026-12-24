import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { serverModules } from "@/modules/server";
import { defineTool, type MetricDefinition, type ServerModule } from "@/modules/types.server";
import { createApp } from "@/worker/app";
import type { AppEnv } from "@/worker/env";
import { coreTools } from "@/worker/mcp/core-tools";
// @ts-expect-error Plain JavaScript without types.
import { planModule } from "../scripts/module-fields.mjs";

const module = (id: string, rest: Partial<ServerModule> = {}): ServerModule => ({ id, name: "Mine", description: "Test only.", api: new Hono<AppEnv>().get("/items", (c) => c.json({ items: [] })), ...rest });
const tool = (name: string) => defineTool({ name, title: "Test", description: "Test only.", input: z.object({}), readOnly: true, run: async () => ({}) });
const metric = (key: string): MetricDefinition => ({ key, label: "Test", description: "Test only.", format: "number", compute: async () => ({ value: 1 }) });

/** Why the Worker does not start with these modules, or null when it does. */
function refusal(...modules: ServerModule[]): string | null {
  try {
    createApp(modules);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/** What `npm run module:new` says about an id. */
function scaffoldRefuses(id: string): boolean {
  try {
    planModule({ id, taken: { tables: [], prefixes: [] } });
    return false;
  } catch {
    return true;
  }
}

describe("module checks at startup", () => {
  it.each<[what: string, modules: ServerModule[], message: string]>([
    ["an id whose API would be open to the public", [module("public")], 'Choose another id for the module "public": the core uses that name itself.'],
    ["the id of the sign-in routes", [module("auth")], 'Choose another id for the module "auth": the core uses that name itself.'],
    ["the id of a core route", [module("settings")], 'Choose another id for the module "settings": the core uses that name itself.'],
    ["an id twice", [module("crm"), module("crm")], 'Two modules have the id "crm": give one of them another id, or take the second one out of sistemele.config.ts.'],
    ["the name of a core tool", [module("mine", { tools: [tool("core_whoami")] })], 'Module "mine": rename the tool "core_whoami" so that it starts with "mine_".'],
    ["the name of another module's tool", [module("mine", { tools: [tool("crm_list_contacts")] })], 'Module "mine": rename the tool "crm_list_contacts" so that it starts with "mine_".'],
    ["the key of another module's metric", [module("mine", { metrics: [metric("crm.open_tasks")] })], 'Module "mine": rename the metric "crm.open_tasks" so that it starts with "mine.".'],
    ["a tool twice", [module("mine", { tools: [tool("mine_list"), tool("mine_list")] })], 'Module "mine": rename one of the two tools called "mine_list".'],
    ["a metric twice", [module("mine", { metrics: [metric("mine.total"), metric("mine.total")] })], 'Module "mine": rename one of the two metrics called "mine.total".'],
    ["a module without the one it needs", [module("mine", { requires: ["crm"] })], 'Module "mine" requires "crm". Enable it in sistemele.config.ts.'],
    ["an id that is not a plain word", [module("public/mine")], 'Change the module id "public/mine" to 2 to 31 lowercase letters and digits that start with a letter, for example "bookings".'],
  ])("refuses %s", (_what, modules, message) => {
    expect(refusal(...modules)).toBe(message);
  });

  it("starts with the modules of this installation, and with one that keeps to the rules", () => {
    expect(refusal(...serverModules)).toBeNull();
    expect(refusal(module("mine", { tools: [tool("mine_list"), tool("mine_get")], metrics: [metric("mine.total")] }), module("mine2", { tools: [tool("mine2_list")] }))).toBeNull();
  });

  it("does not switch off a module that another one needs", () => {
    const pages = module("pages", { websiteOnly: true });
    const start = (...modules: ServerModule[]) => () => createApp(modules, { siteMode: "internal" });
    expect(start(pages, module("mine", { requires: ["pages"] }))).toThrow('Module "mine" requires "pages", which only fills the website and is off while site.mode is "internal". Take "mine" out of sistemele.config.ts, or set websiteOnly in it too.');
    expect(start(pages, module("mine", { requires: ["pages"], websiteOnly: true }))).not.toThrow();
    expect(() => createApp([pages, module("mine", { requires: ["pages"] })], { siteMode: "public" })).not.toThrow();
  });

  it("keeps every path of the core API, and the scaffold knows them too", () => {
    // A module's id is the part after /api/.
    const taken = new Set(createApp([]).routes.flatMap(({ path }) => /^\/api\/([^/*]+)/u.exec(path)?.[1] ?? []));
    expect([...taken]).toEqual(expect.arrayContaining(["auth", "me", "team", "settings", "metrics", "search"]));
    for (const id of [...taken, "public", "core", "mcp"]) {
      expect(refusal(module(id)), id).not.toBeNull();
      expect(scaffoldRefuses(id), `${id} in scripts/module-fields.mjs`).toBe(true);
    }
    // So no other module can have a tool with a core name.
    for (const { name } of coreTools([])) expect(name).toMatch(/^core_/u);
  });

  it("takes the same ids as the scaffold", () => {
    for (const id of ["bookings", "b2b", "ab", "a", "", "2b", "Bookings", "my-module", "my_module", "a".repeat(31), "a".repeat(32)]) {
      expect(refusal(module(id)) !== null, id).toBe(scaffoldRefuses(id));
    }
  });
});
