/** Turns a failure into what happened and what to do about it. */
export interface Explained {
  title: string;
  detail: string;
  code: string;
}

const COPY: Record<string, [string, string]> = {
  TUNNEL_UNAVAILABLE: ['Operation failed safely: no Nym tunnel', 'Nothing was sent. Saesame never falls back to a direct connection. Reload the page and connect again.'],
  TUNNEL_TIMEOUT: ['Operation failed safely: the mixnet did not answer', 'Mixnet paths are sometimes slow. Try again; if it keeps failing, reload to get a new exit.'],
  DESTINATION_NOT_ALLOWED: ['Blocked destination', 'The request was for a host outside the protected allowlist.'],
  REVOKED: ['This credential is not in the group', 'The issuer has not added it yet, or has revoked it. If you just enrolled, the issuer still needs to publish.'],
  STALE_ROOT: ['Membership changed while you were proving', 'Prove again against the new group.'],
  GATE_PAUSED: ['The issuer paused this gate', 'Try again after the issuer resumes it.'],
  NULLIFIER_USED: ['Already redeemed', 'This credential has already used this action. That is the one-use rule working.'],
  CAPACITY_REACHED: ['No places left', 'The action reached its capacity on chain.'],
  ACTION_CLOSED: ['The action is closed', 'Its deadline has passed.'],
  CHALLENGE_USED: ['That challenge was already used', 'Start again to get a new one.'],
  INVALID_CHALLENGE: ['The challenge expired', 'Proving took too long or the challenge was replaced. Start again.'],
  CAPABILITY_EXPIRED: ['Your access expired', 'Prove eligibility again.'],
  ISSUER_UNTRUSTED: ['Unknown issuer', 'This application only trusts gates from its configured issuer.'],
  NOT_FOUND: ['Not found', 'Check the identifier. A new gate takes a few blocks to appear.'],
  CHAIN_UNAVAILABLE: ['BNB testnet could not be read', 'Access stays closed until the chain answers. Try again shortly.'],
  BAD_PASSPHRASE: ['Could not open the credential', 'Wrong passphrase, or the file was altered.'],
  UNAUTHORIZED: ['Not authorised', 'The token was not accepted.'],
  ARTIFACT_MISMATCH: ['Proving files do not match', 'The circuit served does not match the pinned hash. Do not continue.'],
  RATE_LIMITED: ['Too many requests', 'Wait a minute and try again.'],
  BUDGET_EXHAUSTED: ['Relayer budget spent', 'The testnet relayer has no gas budget left.'],
  UPDATE_IN_PROGRESS: ['An update is still confirming', 'Wait a few seconds for the previous change to reach the chain, then try again.'],
  ADMISSION_REQUIRED: ['The service is busy', 'Your browser could not finish its admission work in time. Try again.'],
  CLIENT_UPGRADE_REQUIRED: ['This page is out of date', 'It would use a login format that is no longer accepted. Reload to get the current version.'],
  ALREADY_ENROLLED: ['Already a member', 'This credential is already in the group. The invitation has not been used.'],
  GATE_FULL: ['The group is full', 'No more members can be added. The invitation has not been used.'],
  PASS_INVALID: ['That reviewer pass cannot be used', 'It was already used, has expired or was mistyped. Press Retry to use the public demo instead.']
};

export function explain(error: unknown): Explained {
  const code = (error as { code?: unknown })?.code;
  const key = typeof code === 'string' ? code : 'UNKNOWN';
  const known = COPY[key];
  const message = error instanceof Error ? error.message : String(error);
  return known ? { title: known[0], detail: known[1], code: key } : { title: 'That did not work', detail: message, code: key };
}
