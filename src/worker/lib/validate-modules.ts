import type { ServerModule } from "@/modules/types.server";
import type { SiteMode } from "@/shared/site";
import { coreRoutes } from "../core/routes";

/** The rule of `npm run module:new` (scripts/module-fields.mjs). */
const MODULE_ID = /^[a-z][a-z0-9]{1,30}$/u;

/**
 * What a module cannot be called. /api/auth and /api/public answer without
 * signing in (app.ts), "core" starts the names of the core's own tools, and
 * "mcp" is their endpoint. The rest is read from the routes of the core API.
 */
const coreNames = () => new Set(["auth", "public", "core", "mcp", ...coreRoutes([]).routes.map(({ path }) => path.split("/")[1])]);

function checkNames(id: string, kind: "tool" | "metric", start: string, names: readonly string[]): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (!name.startsWith(start)) throw new Error(`Module "${id}": rename the ${kind} "${name}" so that it starts with "${start}".`);
    if (seen.has(name)) throw new Error(`Module "${id}": rename one of the two ${kind}s called "${name}".`);
    seen.add(name);
  }
}

/**
 * Stops the Worker at startup, with what to change, when a module would get in
 * the way of the core or of another module. The id decides where its API is
 * and whether that needs a sign-in, and how its tools and metrics start: with
 * no id twice, no two modules can have a tool or metric of the same name.
 */
export function validateModules(modules: readonly ServerModule[], siteMode: SiteMode): void {
  const reserved = coreNames();
  const ids = new Set<string>();
  for (const { id } of modules) {
    if (!MODULE_ID.test(id)) throw new Error(`Change the module id "${id}" to 2 to 31 lowercase letters and digits that start with a letter, for example "bookings".`);
    if (reserved.has(id)) throw new Error(`Choose another id for the module "${id}": the core uses that name itself.`);
    if (ids.has(id)) throw new Error(`Two modules have the id "${id}": give one of them another id, or take the second one out of sistemele.config.ts.`);
    ids.add(id);
  }
  // Off without a website (activeModules in ../app.ts), so nothing that stays on may need one.
  const off = new Set(siteMode === "public" ? [] : modules.filter((module) => module.websiteOnly).map((module) => module.id));
  for (const { id, requires = [], tools = [], metrics = [] } of modules) {
    for (const required of requires) {
      if (!ids.has(required)) throw new Error(`Module "${id}" requires "${required}". Enable it in sistemele.config.ts.`);
      if (off.has(required) && !off.has(id)) throw new Error(`Module "${id}" requires "${required}", which only fills the website and is off while site.mode is "internal". Take "${id}" out of sistemele.config.ts, or set websiteOnly in it too.`);
    }
    checkNames(id, "tool", `${id}_`, tools.map((tool) => tool.name));
    checkNames(id, "metric", `${id}.`, metrics.map((metric) => metric.key));
  }
}
