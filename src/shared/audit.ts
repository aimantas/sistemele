/** The way in: the admin panel, the JSON API or MCP with a token, a public page or endpoint, or the system itself (the Cron Trigger). */
export const CHANNELS = ["dashboard", "api", "mcp", "public", "system"] as const;
export type Channel = (typeof CHANNELS)[number];

/** Who to show: "agents" are API tokens, whatever they are used for. */
export const AUDIT_ACTORS = ["people", "agents", "visitors", "system"] as const;
export type AuditActors = (typeof AUDIT_ACTORS)[number];

/** One entry of GET /api/audit and the core_list_audit_log tool. */
export interface AuditItem {
  id: string;
  /** The person, or for a token its owner. "Public" for a visitor. */
  actor: string;
  actorId: string | null;
  /** Null for entries from before channels were recorded. */
  channel: Channel | null;
  /** The API token that was used, with its name at the time. Null when a person did it in the admin panel. */
  token: { id: string; name: string } | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  createdAt: string;
}
