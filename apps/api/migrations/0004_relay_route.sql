-- How the relayer reached the chain for this operation: 'mixnet' or 'direct'.
ALTER TABLE operations ADD COLUMN route TEXT;
