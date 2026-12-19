import type { MetricsResponse, MetricValue, SearchResponse } from "@/shared/api";
import { roleAtLeast } from "@/shared/auth";
import type { SetupInfo } from "@/shared/setup";
import type { ModuleContext, ServerModule } from "@/modules/types.server";
import { emailSetup } from "../email/send";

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

/** The KPI metrics this person may see, with their values. `keys` limits which ones are computed. */
export async function readMetrics(ctx: ModuleContext, modules: readonly ServerModule[], keys: readonly string[] = []): Promise<MetricsResponse> {
  const user = ctx.requireRole("member");
  const definitions = modules.flatMap((module) => module.metrics ?? []).filter((metric) => roleAtLeast(user.role, metric.minRole ?? "member"));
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

/** Records matching `term` from every module that offers search, at most 30. */
export async function searchModules(ctx: ModuleContext, modules: readonly ServerModule[], term: string): Promise<SearchResponse> {
  ctx.requireRole("member");
  const { done, failed } = await settleEach(
    modules.filter((module) => module.search),
    (module) => `${module.id} search`,
    (module) => module.search!(term, ctx),
  );
  return { items: done.flat().slice(0, 30), failed: failed.map(({ id, name }) => ({ module: id, name })) };
}

/**
 * The setup checklist of this installation: the core's own steps and those of
 * the enabled modules. A step is done when its result exists, such as an agent
 * that has made a call; a token that nobody used does not count. Titles and
 * links are in the client (src/app/lib/setup.ts and each module's setupSteps).
 */
export async function readSetup(ctx: ModuleContext, modules: readonly ServerModule[]): Promise<SetupInfo> {
  ctx.requireRole("admin");
  const email = emailSetup(ctx.env);
  const [business, agentCalled, { done, failed }] = await Promise.all([
    ctx.business(),
    ctx.db.value("SELECT 1 FROM api_tokens WHERE last_used_at IS NOT NULL LIMIT 1"),
    settleEach(
      modules.filter((module) => module.setup),
      (module) => `${module.id} setup`,
      (module) => module.setup!(ctx),
    ),
  ]);
  return {
    email,
    steps: [
      { id: "core.company", done: Boolean(business.email) },
      { id: "core.email", done: email.state === "ready" },
      ...done.flat(),
      { id: "core.agent", done: Boolean(agentCalled) },
    ],
    failed: failed.map(({ id, name }) => ({ module: id, name })),
  };
}
