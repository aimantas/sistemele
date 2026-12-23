import type { Channel } from "@/shared/audit";
import type { SessionUser } from "@/shared/auth";
import { newId } from "@/shared/ids";
import type { ModuleContext, ServerModule } from "@/modules/types.server";
import { type Db, placeholders } from "../lib/db";
import { logError } from "../lib/errors";

/**
 * Durable event deliveries (the outbox behind ctx.emit).
 *
 * emit() records one `event_deliveries` row per handling module, then runs
 * the handlers in the request as before. A handler that throws leaves its row
 * pending with a backoff; the Cron Trigger retries it (processDeliveries in
 * ./process.ts). Deliveries are at least once and in order per module, so
 * handlers must be idempotent. After MAX_ATTEMPTS the row is "failed" until
 * an admin retries it.
 */

export const MAX_ATTEMPTS = 8;
/** How long an in-request delivery is left alone before the cron may pick it up (a Worker that died mid-handler). */
export const INLINE_LEASE_MS = 60_000;
/** How long the cron holds a claimed delivery. */
export const CRON_LEASE_MS = 5 * 60_000;
/** Delivered rows are kept this long for troubleshooting, then pruned. */
export const KEEP_DELIVERED_DAYS = 30;

export type DeliveryStatus = "pending" | "done" | "failed";

export interface DeliveryRow {
  id: string;
  event: string;
  moduleId: string;
  payload: string;
  actorId: string | null;
  actorRole: SessionUser["role"] | null;
  actorVia: SessionUser["via"] | null;
  actorChannel: Channel | null;
  actorTokenId: string | null;
  actorTokenName: string | null;
  status: DeliveryStatus;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  createdAt: string;
  deliveredAt: string | null;
}

export const DELIVERY_COLUMNS = `id, event, module_id AS moduleId, payload, actor_id AS actorId, actor_role AS actorRole, actor_via AS actorVia,
  actor_channel AS actorChannel, actor_token_id AS actorTokenId, actor_token_name AS actorTokenName,
  status, attempts, last_error AS lastError, next_attempt_at AS nextAttemptAt, created_at AS createdAt, delivered_at AS deliveredAt`;

/** Minutes to wait after the n-th failed attempt: 1, 2, 4 … capped at 60. */
export function retryDelayMs(attempts: number): number {
  return Math.min(60, 2 ** Math.max(0, attempts - 1)) * 60_000;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 1000);
}

export interface RecordedDelivery {
  id: string;
  module: ServerModule;
  /** The module has older deliveries waiting for a retry: leave this one to the cron so order holds. */
  deferred: boolean;
}

/** Writes one pending delivery per module that handles `event`. */
export async function recordDeliveries(
  db: Db,
  input: { event: string; payload: unknown; modules: readonly ServerModule[]; actor: SessionUser | null; author: { id: string | null; token: { id: string; name: string } | null }; channel: Channel | null; now?: number },
): Promise<RecordedDelivery[]> {
  const handlers = input.modules.filter((module) => typeof (module.events as Record<string, unknown> | undefined)?.[input.event] === "function");
  if (!handlers.length) return [];
  const ids = handlers.map((module) => module.id);
  const backlog = new Set(
    (await db.all<{ moduleId: string }>(
      `SELECT DISTINCT module_id AS moduleId FROM event_deliveries WHERE status = 'pending' AND attempts > 0 AND module_id IN (${placeholders(ids.length)})`,
      ids,
    )).map((row) => row.moduleId),
  );
  const now = input.now ?? Date.now();
  const payload = JSON.stringify(input.payload);
  const recorded = handlers.map((module) => ({ id: newId("evd"), module, deferred: backlog.has(module.id) }));
  await db.batch(
    recorded.map((delivery) =>
      db.prepare(
        `INSERT INTO event_deliveries (id, event, module_id, payload, actor_id, actor_role, actor_via, actor_channel, actor_token_id, actor_token_name, next_attempt_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          delivery.id,
          input.event,
          delivery.module.id,
          payload,
          input.author.id,
          input.actor?.role ?? null,
          input.actor?.via ?? null,
          input.channel,
          input.author.token?.id ?? null,
          input.author.token?.name ?? null,
          iso(delivery.deferred ? now : now + INLINE_LEASE_MS),
          iso(now),
        ],
      ),
    ),
  );
  return recorded;
}

/**
 * Runs one module's handler for a recorded delivery and stores the outcome.
 * Never throws: a failure is logged, audited on the first and last attempt,
 * and scheduled for a retry. Returns true when the handler succeeded.
 */
export async function runDelivery(
  ctx: ModuleContext,
  delivery: { id: string; event: string; module: ServerModule; payload: unknown; attempts: number },
): Promise<boolean> {
  const handler = (delivery.module.events as Record<string, ((payload: unknown, ctx: ModuleContext) => Promise<void>) | undefined> | undefined)?.[delivery.event];
  try {
    if (!handler) throw new Error(`The ${delivery.module.id} module no longer handles ${delivery.event}.`);
    await handler(delivery.payload, ctx);
    await ctx.db.run(
      "UPDATE event_deliveries SET status = 'done', attempts = ?, last_error = NULL, delivered_at = ? WHERE id = ?",
      [delivery.attempts + 1, iso(Date.now()), delivery.id],
    );
    return true;
  } catch (error) {
    const attempts = delivery.attempts + 1;
    const message = errorText(error);
    const exhausted = attempts >= MAX_ATTEMPTS || !handler;
    logError(`[events] ${delivery.module.id} failed on ${delivery.event} (attempt ${attempts})`, error);
    await ctx.db
      .run("UPDATE event_deliveries SET status = ?, attempts = ?, last_error = ?, next_attempt_at = ? WHERE id = ?", [
        exhausted ? "failed" : "pending",
        attempts,
        message,
        iso(Date.now() + retryDelayMs(attempts)),
        delivery.id,
      ])
      .catch((storeError) => logError("[events] could not store the failed attempt", storeError));
    if (attempts === 1 || exhausted) {
      await ctx
        .audit({
          action: exhausted ? "event.gave_up" : "event.failed",
          entityType: "event",
          entityId: delivery.id,
          summary: exhausted
            ? `${delivery.module.id} gave up on ${delivery.event} after ${attempts} attempt${attempts === 1 ? "" : "s"}; retry it in Settings → Events`
            : `${delivery.module.id} could not process ${delivery.event}; it will be retried`,
          data: { event: delivery.event, module: delivery.module.id, attempts, message },
        })
        .catch(() => undefined);
    }
    return false;
  }
}
