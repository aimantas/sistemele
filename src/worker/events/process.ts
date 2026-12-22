import { roleAtLeast, type SessionUser } from "@/shared/auth";
import type { ModuleContext, ServerModule } from "@/modules/types.server";
import { requireEveryModule } from "../auth/token-scope";
import { type ContextInput, createModuleContext } from "../context";
import type { Env } from "../env";
import { Db, parseJsonColumn } from "../lib/db";
import { conflict, notFound } from "../lib/errors";
import { CRON_LEASE_MS, DELIVERY_COLUMNS, type DeliveryRow, type DeliveryStatus, KEEP_DELIVERED_DAYS, runDelivery } from "./deliveries";

export interface ProcessResult {
  delivered: number;
  failed: number;
}

/**
 * Retries pending event deliveries that are due, oldest first, one at a time
 * per module: a module's next delivery waits until the one before it
 * succeeds, so e.g. a void is never applied before the issue it reverses.
 * Called by the Cron Trigger (src/worker/index.ts) and by a manual retry.
 */
export async function processDeliveries(
  env: Env,
  modules: readonly ServerModule[],
  options: { limit?: number; waitUntil?: (promise: Promise<unknown>) => void } = {},
): Promise<ProcessResult> {
  const db = new Db(env.DB);
  const limit = options.limit ?? 50;
  const blocked = new Set<string>();
  const result: ProcessResult = { delivered: 0, failed: 0 };

  while (result.delivered + result.failed < limit) {
    const now = new Date().toISOString();
    // The head of each module's queue, if it is due.
    const heads = (
      await db.all<DeliveryRow>(
        `SELECT ${DELIVERY_COLUMNS} FROM event_deliveries d
         WHERE d.status = 'pending' AND d.next_attempt_at <= ?
           AND NOT EXISTS (SELECT 1 FROM event_deliveries p WHERE p.module_id = d.module_id AND p.status = 'pending' AND p.id < d.id)
         ORDER BY d.id LIMIT ?`,
        [now, limit],
      )
    ).filter((row) => !blocked.has(row.moduleId));
    if (!heads.length) break;

    for (const row of heads) {
      if (result.delivered + result.failed >= limit) break;
      // Claim it, so an overlapping run or a manual retry does not deliver it twice.
      const claim = await db.run("UPDATE event_deliveries SET next_attempt_at = ? WHERE id = ? AND status = 'pending' AND next_attempt_at = ?", [
        new Date(Date.now() + CRON_LEASE_MS).toISOString(),
        row.id,
        row.nextAttemptAt,
      ]);
      if (!claim.meta.changes) {
        blocked.add(row.moduleId);
        continue;
      }
      const module = modules.find((candidate) => candidate.id === row.moduleId) ?? { id: row.moduleId, name: row.moduleId, description: "" };
      const ctx = createModuleContext({ env, ...(await deliveryActor(db, row)), modules, waitUntil: options.waitUntil });
      const ok = await runDelivery(ctx, { id: row.id, event: row.event, module, payload: JSON.parse(row.payload), attempts: row.attempts });
      if (ok) result.delivered++;
      else {
        result.failed++;
        blocked.add(row.moduleId);
      }
    }
  }

  const cutoff = new Date(Date.now() - KEEP_DELIVERED_DAYS * 86_400_000).toISOString();
  await db.run("DELETE FROM event_deliveries WHERE status = 'done' AND delivered_at < ?", [cutoff]);
  return result;
}

/**
 * The person whose action raised the event, so handlers record the same
 * author. As `user` never more than they had then or have now, and nobody if
 * they were disabled since; `author` still names them in the audit log.
 */
async function deliveryActor(db: Db, row: DeliveryRow): Promise<Pick<ContextInput, "user" | "author" | "channel">> {
  // From before channels were recorded: unknown, not guessed.
  const channel = row.actorChannel;
  if (!row.actorId) return { user: null, channel };
  const found = await db.first<{ id: string; email: string; name: string; role: SessionUser["role"]; status: string }>("SELECT id, email, name, role, status FROM users WHERE id = ?", [row.actorId]);
  const token = row.actorTokenId ? { id: row.actorTokenId, name: row.actorTokenName ?? "" } : null;
  const author = { id: row.actorId, label: found ? found.name || found.email : "Someone who left", token };
  if (!found || found.status !== "active" || !row.actorRole) return { user: null, author, channel };
  const { status: _status, ...user } = found;
  // Without `token`: its limits may have changed since, so what needs them is refused. The log names it through `author`.
  return {
    user: { ...user, role: roleAtLeast(user.role, row.actorRole) ? row.actorRole : user.role, via: row.actorVia ?? "session" },
    author,
    channel,
  };
}

/** Puts a delivery back in the queue for an immediate attempt. Returns false when there is nothing to retry. */
export async function requeueDelivery(db: Db, id: string): Promise<boolean> {
  const result = await db.run(
    "UPDATE event_deliveries SET status = 'pending', attempts = 0, next_attempt_at = ? WHERE id = ? AND (status = 'failed' OR (status = 'pending' AND attempts > 0))",
    [new Date().toISOString(), id],
  );
  return Boolean(result.meta.changes);
}

export interface DeliverySummary {
  id: string;
  event: string;
  moduleId: string;
  status: DeliveryStatus;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  createdAt: string;
  deliveredAt: string | null;
  payload: unknown;
}

function summary(row: DeliveryRow): DeliverySummary {
  const { payload, actorId: _actorId, actorRole: _actorRole, actorVia: _actorVia, actorChannel: _actorChannel, actorTokenId: _actorTokenId, actorTokenName: _actorTokenName, ...rest } = row;
  return { ...rest, payload: parseJsonColumn<unknown>(payload, null) };
}

/**
 * Deliveries that need attention (failed, or pending after a failed attempt)
 * by default; `status` narrows to one state. Admins only.
 */
export async function listDeliveries(
  ctx: ModuleContext,
  options: { status?: DeliveryStatus | "attention"; limit?: number } = {},
): Promise<{ items: DeliverySummary[]; counts: { failed: number; retrying: number } }> {
  requireEveryModule(ctx.requireRole("admin"));
  const status = options.status ?? "attention";
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 200);
  const where = status === "attention" ? "status = 'failed' OR (status = 'pending' AND attempts > 0)" : "status = ?";
  const [rows, counts] = await Promise.all([
    ctx.db.all<DeliveryRow>(`SELECT ${DELIVERY_COLUMNS} FROM event_deliveries WHERE ${where} ORDER BY id DESC LIMIT ${limit}`, status === "attention" ? [] : [status]),
    ctx.db.first<{ failed: number; retrying: number }>(
      "SELECT COALESCE(SUM(status = 'failed'), 0) AS failed, COALESCE(SUM(status = 'pending' AND attempts > 0), 0) AS retrying FROM event_deliveries",
    ),
  ]);
  return { items: rows.map(summary), counts: counts ?? { failed: 0, retrying: 0 } };
}

/** Retries one delivery now (and anything due before it for the same module). Admins only. */
export async function retryDelivery(ctx: ModuleContext, modules: readonly ServerModule[], id: string): Promise<DeliverySummary> {
  requireEveryModule(ctx.requireRole("admin"));
  const before = await ctx.db.first<DeliveryRow>(`SELECT ${DELIVERY_COLUMNS} FROM event_deliveries WHERE id = ?`, [id]);
  if (!before) throw notFound("Event delivery");
  if (!(await requeueDelivery(ctx.db, id))) throw conflict(before.status === "done" ? "This event was already delivered." : "This delivery is running now. Check again in a few minutes.");
  await ctx.audit({ action: "event.retried", entityType: "event", entityId: id, summary: `Retried ${before.moduleId} on ${before.event}` });
  await processDeliveries(ctx.env, modules, { limit: 20, waitUntil: (promise) => ctx.waitUntil(promise) });
  const after = await ctx.db.first<DeliveryRow>(`SELECT ${DELIVERY_COLUMNS} FROM event_deliveries WHERE id = ?`, [id]);
  return summary(after ?? before);
}
