-- The Telegram door. No table here has a time of use, and none has a row order: WITHOUT ROWID keeps
-- rows sorted by their key, so the order in which cards and accounts arrived cannot be read back and
-- compared. Nothing names a card and an account together.

-- The bot the token belongs to, as getMe reported it.
CREATE TABLE telegram_bot (
  bot_id   INTEGER PRIMARY KEY,
  username TEXT NOT NULL
) WITHOUT ROWID;

-- One Telegram chat per group and one group per chat.
CREATE TABLE doors (
  door_id        TEXT PRIMARY KEY,
  gate_id        TEXT NOT NULL UNIQUE,
  chat_id        INTEGER NOT NULL UNIQUE,
  -- Link that only asks to join. Made again when missing.
  invite_link    TEXT,
  -- Month whose reminders are complete, when that was, and how far an unfinished round has got.
  reminded_month INTEGER,
  reminded_at    INTEGER,
  remind_cursor  INTEGER
) WITHOUT ROWID;

CREATE TABLE door_codes (
  code_hash  TEXT PRIMARY KEY,
  gate_id    TEXT NOT NULL,
  actor      TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

-- What a card has asked for this month. pass_hash and expires_at are cleared when the pass is used,
-- which leaves only that this nullifier is spent.
CREATE TABLE door_passes (
  door_id    TEXT NOT NULL,
  month      INTEGER NOT NULL,
  nullifier  TEXT NOT NULL,
  pass_hash  TEXT UNIQUE,
  expires_at INTEGER,
  PRIMARY KEY (door_id, month, nullifier)
) WITHOUT ROWID;

-- Accounts that may join, and until which month.
CREATE TABLE door_accounts (
  door_id     TEXT NOT NULL,
  telegram_id INTEGER NOT NULL,
  valid_month INTEGER NOT NULL,
  PRIMARY KEY (door_id, telegram_id)
) WITHOUT ROWID;

-- Accounts the bot let in. Only these are ever removed.
CREATE TABLE door_joined (
  door_id     TEXT NOT NULL,
  telegram_id INTEGER NOT NULL,
  PRIMARY KEY (door_id, telegram_id)
) WITHOUT ROWID;

-- Updates already handled, by day so that they can be dropped.
CREATE TABLE telegram_updates (
  update_id INTEGER PRIMARY KEY,
  day       INTEGER NOT NULL
) WITHOUT ROWID;
