/** Turns a failure into what happened and what to do about it. The code is for reports, not for reading. */
export interface Explained {
  title: string;
  detail: string;
  code: string;
}

const COPY: Record<string, [string, string]> = {
  TUNNEL_UNAVAILABLE: ['Stopped safely: there is no Nym tunnel', 'Nothing was sent. Saesame never uses a direct connection instead. Reload the page and connect again.'],
  TUNNEL_TIMEOUT: ['Stopped safely: Nym did not answer', 'Its paths are sometimes slow. Try again. If it keeps failing, reload to leave the network at another place.'],
  DESTINATION_NOT_ALLOWED: ['That address is not allowed', 'This page may only talk to the service and to BNB testnet.'],
  REVOKED: ['This card is not in the group', 'The organiser has not let it in yet, or has removed it. If you just joined, wait for the organiser.'],
  STALE_ROOT: ['The group changed while you were proving', 'Prove again. The new member list is used by itself.'],
  POLICY_CHANGED: ['The group’s description changed', 'Reload the page and try again.'],
  GATE_PAUSED: ['The organiser paused this group', 'Try again once it is open.'],
  NULLIFIER_USED: ['Already claimed', 'This card has already used this benefit or answered this question. Each card can do that once.'],
  CAPACITY_REACHED: ['No places left', 'All of them have been claimed.'],
  ACTION_CLOSED: ['Closed', 'The last day to claim this has passed.'],
  CHALLENGE_USED: ['That question was already answered', 'Start again to get a new one.'],
  INVALID_CHALLENGE: ['That took too long', 'The one-time question is only good for three minutes. Start again.'],
  CAPABILITY_EXPIRED: ['Your access has run out', 'Prove again that you are a member.'],
  ISSUER_UNTRUSTED: ['Not a group of this service', 'This site only opens groups that its own service has signed.'],
  BAD_PROOF: ['The proof was not accepted', 'Start again. If it keeps happening, reload the page.'],
  PROOF_UNSUPPORTED: ['The proof was not accepted', 'Reload the page to get the current version.'],
  NOT_FOUND: ['Not found', 'Check that it is complete. A new group takes about a minute to appear.'],
  CHAIN_UNAVAILABLE: ['BNB testnet could not be read', 'Everything stays closed until it answers. Try again shortly.'],
  BAD_PASSPHRASE: ['That did not open', 'The passphrase is wrong, or the file was changed.'],
  NAMES_LOCKED: ['Those names did not open', 'The passphrase is wrong, or this is not a file of names from Saesame.'],
  UNAUTHORIZED: ['That access key is not known', 'Check that it is complete. A replaced key stops working at once.'],
  FORBIDDEN: ['Your access key does not allow that', 'Ask whoever gave it to you.'],
  SUSPENDED: ['This access key is suspended', 'Ask whoever gave it to you.'],
  LIMIT_REACHED: ['That is over your limit', 'The owner of the service sets how many groups, updates a day and places you can use.'],
  INVALID_REQUEST: ['Something in that was not right', 'Check what you filled in and try again.'],
  INVITE_INVALID: ['This invitation does not work', 'It was already used, has run out or is incomplete. Ask the organiser for a new one.'],
  ARTIFACT_MISMATCH: ['A file needed for the proof is not the right one', 'Do not go on. Nothing was sent.'],
  RATE_LIMITED: ['Too many requests', 'Wait a minute and try again.'],
  BUDGET_EXHAUSTED: ['The service has no money left for fees', 'It pays the network fee for everybody here. Its owner has to add more.'],
  UPDATE_IN_PROGRESS: ['The last change is still on its way', 'Wait until it has reached the chain, then try again.'],
  ADMISSION_REQUIRED: ['The service is busy', 'Your browser could not finish the extra work it asked for in time. Try again.'],
  CLIENT_UPGRADE_REQUIRED: ['This page is out of date', 'Reload it to get the current version.'],
  ALREADY_ENROLLED: ['You are already in', 'This card is already in the group. The invitation has not been used.'],
  GATE_FULL: ['The group is full', 'Nobody else can be added. The invitation has not been used.'],
  PASS_INVALID: ['That reviewer pass cannot be used', 'It was already used, has expired or was mistyped. Press Retry to use the public demo instead.'],
  DOOR_USED: ['This card already let somebody in this month', 'One card lets in one Telegram account a month. You can do it again next month.'],
  DOOR_CONNECTED: ['Already connected', 'This group has a Telegram group. Disconnect it before connecting another.'],
  SIGNATURE_INVALID: ['The signature does not fit', 'Choose the account in your wallet that you want to join with, and sign again.'],
  WALLET_NOT_ELIGIBLE: ['This wallet does not hold enough', 'The group asks for more. If you have just received it, wait a few seconds until BNB testnet has confirmed it.'],
  WALLET_USED: ['This wallet already brought a card', 'Each wallet can bring one card into a group. Use that card, or ask the organiser for an invitation.'],
  TOKEN_INVALID: ['No such token', 'There is no token of that kind at this address on BNB testnet.'],
  WALLET_SILENT: ['The wallet did not answer', 'Open it, choose an account and try again.'],
  '4001': ['You declined in your wallet', 'Nothing was signed and nothing was sent.'],
  '-32002': ['Your wallet is still asking', 'Open it and answer the request that is waiting there.'],
  TELEGRAM_UNAVAILABLE: ['Telegram did not answer', 'Nothing was changed. Try again shortly.'],
  NOT_CONFIGURED: ['The service is not set up for this', 'Its owner has to finish the setup.'],
  REVERTED: ['BNB testnet refused it', 'Nothing was changed. Try again.'],
  INTERNAL: ['Something failed at the service', 'Nothing was granted. Try again shortly.']
};

export function explain(error: unknown): Explained {
  const code = (error as { code?: unknown })?.code;
  // Wallets answer with numbers (EIP-1193).
  const key = typeof code === 'string' || typeof code === 'number' ? String(code) : 'UNKNOWN';
  const known = COPY[key];
  const message = error instanceof Error ? error.message : String(error);
  return known ? { title: known[0], detail: known[1], code: key } : { title: 'That did not work', detail: message, code: key };
}
