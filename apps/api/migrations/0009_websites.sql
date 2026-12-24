-- Web sites where members may use a group, beside the service's own. An organiser asks, the owner
-- decides, and the answer counts for that organiser's groups only.
CREATE TABLE websites (
  site_id      TEXT NOT NULL UNIQUE,
  -- 'owner' or the id of an organiser.
  owner_id     TEXT NOT NULL,
  origin       TEXT NOT NULL,
  state        TEXT NOT NULL CHECK (state IN ('waiting','approved','refused')),
  requested_at INTEGER NOT NULL,
  decided_at   INTEGER,
  PRIMARY KEY (owner_id, origin)
) WITHOUT ROWID;
