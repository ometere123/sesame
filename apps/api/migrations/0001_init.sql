-- Verification-side state holds no holder identity, no proof and no IP address.
CREATE TABLE gates (
  gate_id     TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  policy      TEXT NOT NULL,
  policy_hash TEXT NOT NULL,
  issuer      TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

-- Issuer-side tables. Never joined with challenges or operations. They store commitments and
-- invitation hashes only: no names, e-mail addresses or wallets.
CREATE TABLE issuer_members (
  gate_id       TEXT NOT NULL,
  position      INTEGER NOT NULL,
  commitment    TEXT NOT NULL,
  revoked_epoch INTEGER,
  PRIMARY KEY (gate_id, position),
  UNIQUE (gate_id, commitment)
);
CREATE TABLE issuer_invites (
  invite_hash TEXT PRIMARY KEY,
  gate_id     TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER
);

CREATE TABLE epochs (
  gate_id       TEXT NOT NULL,
  epoch         INTEGER NOT NULL,
  root          TEXT NOT NULL,
  snapshot_hash TEXT NOT NULL,
  object_key    TEXT NOT NULL,
  member_count  INTEGER NOT NULL,
  anchored_at   INTEGER,
  tx_hash       TEXT,
  PRIMARY KEY (gate_id, epoch)
);

CREATE TABLE challenges (
  challenge_id TEXT PRIMARY KEY,
  nonce_hash   TEXT NOT NULL UNIQUE,
  gate_id      TEXT NOT NULL,
  audience     TEXT NOT NULL,
  purpose      TEXT NOT NULL,
  policy_hash  TEXT NOT NULL,
  epoch        INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  consumed_at  INTEGER
);
CREATE INDEX challenges_expiry ON challenges (expires_at);

-- Durable outbox for every chain write.
CREATE TABLE operations (
  id                TEXT PRIMARY KEY,
  seq               INTEGER NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('create_gate','register_action','advance_root','set_paused','redeem')),
  gate_id           TEXT NOT NULL,
  action_id         TEXT,
  nullifier         TEXT,
  ticket_commitment TEXT,
  status            TEXT NOT NULL CHECK (status IN ('queued','submitted','reconciling','confirmed','rejected')),
  payload           TEXT,
  status_token_hash TEXT,
  tx_hash           TEXT UNIQUE,
  tx_nonce          INTEGER,
  raw_tx            TEXT,
  reserved_wei      TEXT,
  spent_wei         TEXT,
  reason            TEXT,
  attempts          INTEGER NOT NULL DEFAULT 0,
  lease_until       INTEGER,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
CREATE INDEX operations_open ON operations (status, seq);
-- One live redemption per credential per action. Rejected attempts may be retried.
CREATE UNIQUE INDEX one_redemption ON operations (gate_id, action_id, nullifier)
  WHERE kind = 'redeem' AND status <> 'rejected';

CREATE TABLE relayer_lock (id INTEGER PRIMARY KEY CHECK (id = 1), holder TEXT, expires_at INTEGER NOT NULL);
INSERT INTO relayer_lock (id, holder, expires_at) VALUES (1, NULL, 0);

CREATE TABLE resources (
  resource_id TEXT PRIMARY KEY,
  gate_id     TEXT NOT NULL,
  title       TEXT NOT NULL,
  object_key  TEXT NOT NULL,
  sha256      TEXT NOT NULL
);

CREATE TABLE rate_counters (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL);

CREATE TABLE audit_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      INTEGER NOT NULL,
  action  TEXT NOT NULL,
  gate_id TEXT,
  detail  TEXT
);

-- One row per scheduled job: a lease against overlap and a record of the last outcome.
CREATE TABLE job_runs (
  name         TEXT PRIMARY KEY,
  lease_until  INTEGER NOT NULL DEFAULT 0,
  last_started INTEGER NOT NULL DEFAULT 0,
  last_success INTEGER,
  last_failure INTEGER,
  detail       TEXT,
  runs         INTEGER NOT NULL DEFAULT 0
);
INSERT INTO job_runs (name) VALUES ('reconcile'), ('sync'), ('cleanup');

-- Result of comparing stored snapshots with the chain. Informational only.
CREATE TABLE gate_health (
  gate_id    TEXT PRIMARY KEY,
  status     TEXT NOT NULL,
  epoch      INTEGER NOT NULL,
  checked_at INTEGER NOT NULL
);
