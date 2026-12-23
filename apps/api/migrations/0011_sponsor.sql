-- A transaction whose gas a sponsor pays. Its hash is kept when the relayer has to pay for the same
-- nonce after all, because either of the two may be the one that lands.
ALTER TABLE operations ADD COLUMN sponsored_hash TEXT;
-- Until when the sponsor has time. NULL once the relayer pays, or if there never was a sponsor.
ALTER TABLE operations ADD COLUMN sponsored_until INTEGER;
-- Until when this key does not ask the sponsor, after one that did not deliver.
ALTER TABLE relayer_lanes ADD COLUMN unsponsored_until INTEGER NOT NULL DEFAULT 0;
