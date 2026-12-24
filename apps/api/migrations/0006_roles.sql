-- People who run groups. An organiser owns groups; a helper works for one organiser, or for the
-- owner of the service when organiser_id is null. The owner has no row: their token is a secret of
-- the Worker. Keys are random and only their hashes are stored.
CREATE TABLE staff (
  staff_id         TEXT PRIMARY KEY,
  role             TEXT NOT NULL CHECK (role IN ('organiser','helper')),
  organiser_id     TEXT,
  label            TEXT NOT NULL,
  key_hash         TEXT NOT NULL UNIQUE,
  max_groups       INTEGER,
  max_publications INTEGER,
  max_claims       INTEGER,
  created_at       INTEGER NOT NULL,
  suspended_at     INTEGER
);
CREATE INDEX staff_of_organiser ON staff (organiser_id);

CREATE TABLE helper_gates (
  staff_id TEXT NOT NULL,
  gate_id  TEXT NOT NULL,
  PRIMARY KEY (staff_id, gate_id)
) WITHOUT ROWID;
CREATE INDEX helpers_of_gate ON helper_gates (gate_id);

-- Null: the group belongs to the owner of the service, as every group did before.
ALTER TABLE gates ADD COLUMN organiser_id TEXT;
-- Places of all its one-use actions together. Null for groups made before this was recorded.
ALTER TABLE gates ADD COLUMN claim_capacity INTEGER;
-- Counts changes to the member list that a publication under way has to notice.
ALTER TABLE gates ADD COLUMN member_version INTEGER NOT NULL DEFAULT 0;
CREATE INDEX gates_of_organiser ON gates (organiser_id);

-- Who did it: 'owner', an id from staff, 'service' or 'visitor'.
ALTER TABLE audit_log ADD COLUMN actor TEXT;
CREATE INDEX audit_by_actor ON audit_log (actor, at);
CREATE INDEX audit_by_gate ON audit_log (gate_id, id);

-- The id is public to the organiser and lets them keep private names in their own browser. It is
-- not the invitation and cannot be used as one.
ALTER TABLE issuer_invites ADD COLUMN invite_id TEXT;
ALTER TABLE issuer_invites ADD COLUMN member_days INTEGER;
CREATE INDEX invites_of_gate ON issuer_invites (gate_id);

ALTER TABLE issuer_members ADD COLUMN invite_id TEXT;
ALTER TABLE issuer_members ADD COLUMN expires_at INTEGER;
-- 1: removed earlier and let back in, waiting for the next publication.
ALTER TABLE issuer_members ADD COLUMN readmit INTEGER NOT NULL DEFAULT 0;
-- 1: keeps an empty group's root from being zero. Nobody holds a secret for it.
ALTER TABLE issuer_members ADD COLUMN placeholder INTEGER NOT NULL DEFAULT 0;
CREATE INDEX members_by_expiry ON issuer_members (expires_at) WHERE expires_at IS NOT NULL AND revoked_epoch IS NULL;
CREATE INDEX members_removed ON issuer_members (gate_id, revoked_epoch) WHERE revoked_epoch > 1;
