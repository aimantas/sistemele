-- Core: which token and which way in, next to who. Entries from before this
-- have no channel: what they went through was not recorded.

ALTER TABLE audit_log ADD COLUMN channel TEXT CHECK (channel IN ('dashboard', 'api', 'mcp', 'public', 'system'));
-- The token's name as it was then, so the entry still says it after the token is revoked.
ALTER TABLE audit_log ADD COLUMN token_id TEXT;
ALTER TABLE audit_log ADD COLUMN token_name TEXT;
CREATE INDEX audit_log_token_idx ON audit_log(token_id, created_at) WHERE token_id IS NOT NULL;

-- A reaction that is retried later is recorded like the action that caused it.
ALTER TABLE event_deliveries ADD COLUMN actor_channel TEXT;
ALTER TABLE event_deliveries ADD COLUMN actor_token_id TEXT;
ALTER TABLE event_deliveries ADD COLUMN actor_token_name TEXT;
