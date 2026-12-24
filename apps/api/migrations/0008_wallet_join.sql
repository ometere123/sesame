-- Joining with a BNB wallet. A wallet address is in none of these tables: only a keyed hash of it,
-- made for one group, so the same wallet looks different in every group.

-- What a wallet has to hold. Changing a rule gives it a new id, and answers to the old one count no more.
CREATE TABLE wallet_rules (
  gate_id     TEXT PRIMARY KEY,
  rule_id     TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('native','erc20','erc721','erc1155')),
  token       TEXT,
  token_id    TEXT,
  -- In the token's smallest unit, and as people read it.
  minimum     TEXT NOT NULL,
  amount      TEXT NOT NULL,
  member_days INTEGER
) WITHOUT ROWID;

-- One message to sign, good once. It names a card, never a wallet.
CREATE TABLE wallet_challenges (
  nonce_hash TEXT PRIMARY KEY,
  gate_id    TEXT NOT NULL,
  rule_id    TEXT NOT NULL,
  commitment TEXT NOT NULL,
  audience   TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0,
  claim      TEXT
) WITHOUT ROWID;

-- One card per wallet and group. card_hash lets the same wallet renew the same card.
CREATE TABLE wallet_cards (
  gate_id     TEXT NOT NULL,
  wallet_hash TEXT NOT NULL,
  card_hash   TEXT NOT NULL,
  PRIMARY KEY (gate_id, wallet_hash)
) WITHOUT ROWID;

-- 1: the card came with a wallet instead of an invitation. The organiser sees this and no address.
ALTER TABLE issuer_members ADD COLUMN by_wallet INTEGER NOT NULL DEFAULT 0;
