-- Several relayer keys. Each has its own lease and its own nonces; all share one gas budget.
-- Replaces the single row of relayer_lock, which stays so that the previous release still runs.
CREATE TABLE relayer_lanes (
  address        TEXT PRIMARY KEY,
  holder         TEXT,
  expires_at     INTEGER NOT NULL DEFAULT 0,
  -- Until when this key takes no new work, because it had no gas or its calls failed.
  rest_until     INTEGER NOT NULL DEFAULT 0
);

-- The address that sends this operation, in lower case. NULL in rows sent before there were
-- several: those belong to the first key.
ALTER TABLE operations ADD COLUMN relayer TEXT;
-- When its receipt was first seen, before the block was final.
ALTER TABLE operations ADD COLUMN mined_at INTEGER;

-- Two transactions of one key can never wait for the chain with the same nonce.
CREATE UNIQUE INDEX one_nonce ON operations (relayer, tx_nonce) WHERE status IN ('submitted','reconciling');
CREATE INDEX operations_nonces ON operations (relayer, tx_nonce);
CREATE INDEX operations_gate ON operations (gate_id, seq);

-- The next time the queue will wake the relayer, in milliseconds; 0 when nothing is on its way.
-- Keeps a burst of claims from sending a wake-up each.
CREATE TABLE relayer_wake (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL DEFAULT 0);
INSERT INTO relayer_wake (id, at) VALUES (1, 0);
