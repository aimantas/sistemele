import type { MetricsResponse, MetricValue, SearchResponse } from "@/shared/api";
import { roleAtLeast } from "@/shared/auth";
import type { ModuleContext, ServerModule } from "@/modules/types.server";
import { allowsModule } from "../auth/token-scope";

/**
 * Core services that ask every module, shared by the JSON API (./routes.ts)
 * and the MCP core tools. A module that throws is logged and named in
 * `failed`; the others still answer.
 */

/** Runs `run` for each item on its own. Both lists keep the order of `items`; `label` names an item in the log. */
async function settleEach<T, R>(items: readonly T[], label: (item: T) => string, run: (item: T) => Promise<R>): Promise<{ done: R[]; failed: T[] }> {
  const results = await Promise.allSettled(items.map(async (item) => run(item)));
  const done: R[] = [];
  const failed: T[] = [];
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") done.push(result.value);
    else {
      console.error(`[core] ${label(items[index])} failed`, result.reason);
      failed.push(items[index]);
    }
  }
  return { done, failed };
}

/** The KPI metrics this person or token may see, with their values. `keys` limits which ones are computed. */
export async function readMetrics(ctx: ModuleContext, modules: readonly ServerModule[], keys: readonly string[] = []): Promise<MetricsResponse> {
  const user = ctx.requireRole("member");
  const definitions = modules.filter((module) => allowsModule(user, module.id)).flatMap((module) => module.metrics ?? []).filter((metric) => roleAtLeast(user.role, metric.minRole ?? "member"));
  const { done, failed } = await settleEach(
    keys.length ? definitions.filter((metric) => keys.includes(metric.key)) : definitions,
    (metric) => `metric ${metric.key}`,
    async (metric): Promise<MetricValue> => ({ key: metric.key, label: metric.label, format: metric.format, ...(await metric.compute(ctx)) }),
  );
  return {
    items: done,
    failed: failed.map(({ key, label }) => ({ key, label })),
    available: definitions.map(({ key, label, description, format }) => ({ key, label, description, format })),
  };
}

/** Records matching `term` from every module that offers search and that a token may read, at most 30. */
export async function searchModules(ctx: ModuleContext, modules: readonly ServerModule[], term: string): Promise<SearchResponse> {
  const user = ctx.requireRole("member");
  const { done, failed } = await settleEach(
    modules.filter((module) => module.search && allowsModule(user, module.id)),
    (module) => `${module.id} search`,
    (module) => module.search!(term, ctx),
  );
  return { items: done.flat().slice(0, 30), failed: failed.map(({ id, name }) => ({ module: id, name })) };
}
