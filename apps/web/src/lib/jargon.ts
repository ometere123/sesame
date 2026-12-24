/**
 * Words that belong in the developer documentation. Pages for members and organisers say the same
 * thing plainly; the browser tests read every such page and look for these.
 */
export const JARGON =
  /\b(epochs?|merkle|roots?|commitments?|nullifiers?|capabilit(?:y|ies)|snapshots?|revok\w*|revocations?|relayers?|zero-knowledge|semaphore|witness|calldata|outbox|enrol\w*|issuers?|credentials?|gates?|audiences?|redeem\w*|redemptions?|holders?|mixnet|circuits?|nonces?|RPC|F[1-6]|eligib\w+|anchored)\b/i;
