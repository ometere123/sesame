-- One throwaway gate per guided demo, so no visitor can change what another sees. The commitment
-- belongs to a credential generated in the visitor's browser and never used anywhere else.
CREATE TABLE demo_sessions (
  session_id  TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL,
  gate_id     TEXT NOT NULL UNIQUE,
  action_id   TEXT NOT NULL,
  commitment  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  revoked_at  INTEGER
);
CREATE INDEX demo_sessions_expiry ON demo_sessions (expires_at);
