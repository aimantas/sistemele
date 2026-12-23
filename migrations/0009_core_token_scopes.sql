-- Core: what an API token may do, and until when. Tokens made before this keep
-- reading and writing in every module and never expire, but like new ones they
-- cannot manage people, settings or tokens unless an owner allows it.

ALTER TABLE api_tokens ADD COLUMN access TEXT NOT NULL DEFAULT 'write' CHECK (access IN ('read', 'write'));
-- JSON array of module ids; NULL means every module, also ones added later.
ALTER TABLE api_tokens ADD COLUMN modules TEXT;
-- NULL means it does not expire.
ALTER TABLE api_tokens ADD COLUMN expires_at TEXT;
ALTER TABLE api_tokens ADD COLUMN can_manage INTEGER NOT NULL DEFAULT 0 CHECK (can_manage IN (0, 1));
