-- How many proofs have been checked against a challenge, so one challenge cannot be used to spend
-- verification capacity without limit.
ALTER TABLE challenges ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;

-- A random marker of the request that claimed an invitation, so claiming it and adding the member
-- happen in one transaction.
ALTER TABLE issuer_invites ADD COLUMN claim TEXT;

-- At most one membership update per gate may be waiting for the chain.
CREATE UNIQUE INDEX one_pending_update ON operations (gate_id)
  WHERE kind IN ('create_gate','advance_root') AND status IN ('queued','submitted','reconciling');

-- A repeated request for a demo session finds the one it already made.
CREATE INDEX demo_sessions_token ON demo_sessions (token_hash);

-- Single-use passes to demonstration capacity reserved for reviewers. Only hashes are stored.
CREATE TABLE demo_passes (
  pass_hash  TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);
