import { z } from "zod";
import { AUDIT_ACTORS, type AuditActors, type AuditItem, type Channel } from "@/shared/audit";
import type { ModuleContext } from "@/modules/types.server";
import { requireEveryModule } from "../auth/token-scope";

/** Filters of GET /api/audit and core_list_audit_log. */
export const auditQuerySchema = z.object({
  by: z.enum(AUDIT_ACTORS).optional(),
  tokenId: z.string().max(80).optional(),
  actorId: z.string().max(80).optional(),
  entityType: z.string().max(40).optional(),
  entityId: z.string().max(80).optional(),
  /** The id of the last entry you have: gives the ones before it. */
  before: z.string().max(80).optional(),
  since: z.iso.datetime({ offset: true, error: "Give the time as 2026-03-01T09:00:00Z." }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const BY: Record<AuditActors, string> = {
  // An entry from before channels were recorded could be either, so it counts as neither.
  people: "actor_id IS NOT NULL AND token_id IS NULL AND channel IS NOT NULL",
  agents: "token_id IS NOT NULL",
  visitors: "channel = 'public' AND actor_id IS NULL",
  system: "channel = 'system'",
};

/** The audit log, newest first. Admins only. */
export async function listAudit(ctx: ModuleContext, query: z.infer<typeof auditQuerySchema>): Promise<{ items: AuditItem[]; hasMore: boolean }> {
  requireEveryModule(ctx.requireRole("admin"));
  const where: string[] = query.by ? [BY[query.by]] : [];
  const params: Array<string | number> = [];
  const add = (sql: string, value: string | undefined) => {
    if (value === undefined) return;
    where.push(sql);
    params.push(value);
  };
  add("token_id = ?", query.tokenId);
  add("actor_id = ?", query.actorId);
  add("entity_type = ?", query.entityType);
  add("entity_id = ?", query.entityId);
  add("created_at >= ?", query.since && new Date(query.since).toISOString());

  add("(created_at, id) < (SELECT created_at, id FROM audit_log WHERE id = ?)", query.before);

  const rows = await ctx.db.all<Omit<AuditItem, "token"> & { channel: Channel | null; tokenId: string | null; tokenName: string | null }>(
    `SELECT id, actor_label AS actor, actor_id AS actorId, channel, token_id AS tokenId, token_name AS tokenName, action,
            entity_type AS entityType, entity_id AS entityId, summary, created_at AS createdAt
     FROM audit_log ${where.length ? `WHERE ${where.map((sql) => `(${sql})`).join(" AND ")}` : ""} ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, query.limit + 1],
  );
  const items = rows.slice(0, query.limit).map(({ tokenId, tokenName, ...item }) => ({ ...item, token: tokenId ? { id: tokenId, name: tokenName ?? "" } : null }));
  return { items, hasMore: rows.length > query.limit };
}
