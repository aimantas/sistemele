-- Core: durable event deliveries (an outbox). ctx.emit() writes one row per
-- event and handling module before the handler runs. A handler that fails is
-- retried by the Cron Trigger with backoff, in order per module, instead of
-- being lost; after the last attempt the row is "failed" and an admin can
-- retry it (Settings -> Events, or the core_retry_event_delivery tool).

CREATE TABLE event_deliveries (
  id TEXT PRIMARY KEY,
  event TEXT NOT NULL,
  module_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  actor_id TEXT,
  actor_role TEXT CHECK (actor_role IN ('owner', 'admin', 'member')),
  actor_via TEXT CHECK (actor_via IN ('session', 'token')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_attempt_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  delivered_at TEXT
);
CREATE INDEX event_deliveries_due_idx ON event_deliveries(status, next_attempt_at);
CREATE INDEX event_deliveries_module_idx ON event_deliveries(module_id, status, id);
