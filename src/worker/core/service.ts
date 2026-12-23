import type { MetricsResponse, MetricValue, SearchResponse, SearchResult } from "@/shared/api";
import { roleAtLeast } from "@/shared/auth";
import type { SetupInfo } from "@/shared/setup";
import type { ModuleContext, ServerModule } from "@/modules/types.server";
import { allowsModule, requireEveryModule } from "../auth/token-scope";
import { emailSetup } from "../email/send";
import { emailProven } from "../email/test-email";
import { logError } from "../lib/errors";
import { foldText } from "../lib/search";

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
      logError(`[core] ${label(items[index])} failed`, result.reason);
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

/** Records matching `term` from every module that offers search and that a token may read, at most 30 of each. Titles that start with it come first. */
export async function searchModules(ctx: ModuleContext, modules: readonly ServerModule[], term: string): Promise<SearchResponse> {
  const user = ctx.requireRole("member");
  const { done, failed } = await settleEach(
    modules.filter((module) => module.search && allowsModule(user, module.id)),
    (module) => `${module.id} search`,
    (module) => module.search!(term, ctx),
  );
  const start = foldText(term);
  const startsWithTerm = (item: SearchResult) => foldText(item.title).startsWith(start);
  // Cut per module, so one with many results never hides another's.
  const items = done.flatMap((found) => found.slice(0, 30)).sort((a, b) => Number(startsWithTerm(b)) - Number(startsWithTerm(a)));
  return { items, failed: failed.map(({ id, name }) => ({ module: id, name })) };
}

/** `business.name` in sistemele.config.ts as the kit ships it. */
const SHIPPED_NAME = "Sistemėlė Demo";

/**
 * The setup checklist of this installation: the core's own steps and those of
 * the enabled modules. A step is done when its result exists, such as an agent
 * that has made a call; a token that nobody used does not count. Titles and
 * links are in the client (src/app/lib/setup.ts and each module's setupSteps).
 */
export async function readSetup(ctx: ModuleContext, modules: readonly ServerModule[]): Promise<SetupInfo> {
  requireEveryModule(ctx.requireRole("admin"));
  const email = emailSetup(ctx.env);
  const [business, proven, agentCalled, { done, failed }] = await Promise.all([
    ctx.business(),
    emailProven(ctx.db),
    ctx.db.value("SELECT 1 FROM api_tokens WHERE last_used_at IS NOT NULL LIMIT 1"),
    settleEach(
      modules.filter((module) => module.setup),
      (module) => `${module.id} setup`,
      (module) => module.setup!(ctx),
    ),
  ]);
  const ready = email.state === "ready";
  return {
    // A key and a sender can both be set and wrong; only an accepted email shows that they work.
    email: ready && !proven ? { ...email, text: `${email.text} Send a test email to see that it arrives.` } : email,
    steps: [
      // The name the kit ships with is on every quote until someone changes it.
      { id: "core.company", done: Boolean(business.email) && business.name !== SHIPPED_NAME },
      { id: "core.email", done: ready && proven },
      ...done.flat(),
      { id: "core.agent", done: Boolean(agentCalled) },
    ],
    failed: failed.map(({ id, name }) => ({ module: id, name })),
  };
}
