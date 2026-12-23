-- What the tickets of a question seal: one option and the salt that shows it. Read by nobody before the
-- question closes, public afterwards, so that anybody can count again. No time is kept.
CREATE TABLE votes (
  gate_id   TEXT NOT NULL,
  action_id TEXT NOT NULL,
  nullifier TEXT NOT NULL,
  choice    INTEGER NOT NULL,
  salt      TEXT NOT NULL,
  PRIMARY KEY (gate_id, action_id, nullifier)
) WITHOUT ROWID;
