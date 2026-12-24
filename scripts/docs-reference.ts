/**
 * Generates the developer reference from the code itself: HTTP routes and request schemas, SDK
 * exports from the TypeScript checker, contract ABIs and NatSpec, and error codes.
 *
 *   tsx scripts/docs-reference.ts            write apps/web/content/reference.json and downloads
 *   tsx scripts/docs-reference.ts --check    fail if the committed reference is out of date
 *   tsx scripts/docs-reference.ts --capture  refresh example responses from the deployed service
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import ts from 'typescript';
import { z } from 'zod';
import { actionGateAbi, gateRegistryAbi } from '../packages/contracts/generated/index.ts';
import {
  challengeRequest, changeHelperRequest, changeOrganiserRequest, createGateRequest, createHelperRequest, createOrganiserRequest, decideWebsiteRequest, doorPassRequest, enrollmentRequest,
  ERRORS, inviteRequest, redemptionRequest, renewalRequest, walletChallengeRequest, walletEnrollmentRequest, walletRuleRequest, websiteRequest, transferRequest, updateResourceRequest, verifyRequest,
  admissionWork, bytes32, decimal, policySchema, proofSchema, snapshotSchema
} from '../packages/types/src/index.ts';

const root = new URL('../', import.meta.url);
const at = (path: string) => new URL(path, root);
const read = (path: string) => readFileSync(at(path), 'utf8');

type Auth = 'none' | 'telegram' | 'capability' | 'status-token' | 'owner' | 'organiser' | 'helper' | 'scheduler' | 'session';
interface Endpoint {
  id: string;
  group: 'Holder' | 'Issuer' | 'Demo' | 'Service';
  method: 'GET' | 'POST';
  path: string;
  title: string;
  flow: string | null;
  /** For issuer routes, the least role that may call it. */
  auth: Auth;
  description: string;
  request?: z.ZodType;
  response: string;
  errors: string[];
}

const endpoints: Endpoint[] = [
  {
    id: 'get-gate', group: 'Holder', method: 'GET', path: '/v1/gates/:gateId', title: 'Read a gate', flow: 'F2', auth: 'none',
    description: 'Returns the gate’s current finalized chain state, the canonical policy bytes and each action’s counters. The policy is a string so that a client can hash the exact bytes and compare them with the hash on chain. Do not take the root from this response: read it from the registry yourself.',
    response: '{ gateId, issuer, epoch, root, snapshotHash, policyHash, paused, policy, actions: [{ id, deadline, capacity, redeemed }], door: { id, bot, month } | null, wallet: { kind, token, tokenId, minimum, amount, memberDays } | null }',
    errors: ['NOT_FOUND', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'get-snapshot', group: 'Holder', method: 'GET', path: '/v1/gates/:gateId/snapshots/:epoch', title: 'Download the group snapshot', flow: 'F3', auth: 'none',
    description: 'The whole group for one epoch, byte for byte the same for every caller. There is deliberately no lookup by member or index. The body is the snapshot document itself, not an envelope, because its hash is anchored on chain.',
    response: 'The snapshot document (see the Snapshot schema).',
    errors: ['INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'create-challenge', group: 'Holder', method: 'POST', path: '/v1/challenges', title: 'Request a login challenge', flow: 'F2', auth: 'none',
    description: 'Issues a single-use challenge bound to a gate, your origin, the current epoch and policy. It expires after three minutes. The audience must be listed in the gate policy and allowed by the service. `protocol` must be 2: your client adds 32 random bytes of its own to every proof. When a gate is busy the answer is ADMISSION_REQUIRED with a puzzle; solve it and send `work`.',
    request: challengeRequest,
    response: '{ challengeId, nonce, expiresAt, epoch }',
    errors: ['INVALID_REQUEST', 'CLIENT_UPGRADE_REQUIRED', 'NOT_FOUND', 'FORBIDDEN', 'ADMISSION_REQUIRED', 'RATE_LIMITED', 'GATE_PAUSED', 'POLICY_CHANGED', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'verify', group: 'Holder', method: 'POST', path: '/v1/verify', title: 'Verify a membership proof', flow: 'F4', auth: 'none',
    description: 'Recomputes the expected scope and message from server state, chain state and your `holderNonce`, calls the verifier contract at the finalized block, consumes the challenge atomically and returns an access grant that names no one. Choose a new `holderNonce` for every proof. A challenge accepts three attempts.',
    request: verifyRequest,
    response: '{ capability, expiresAt, resources: [{ id, title }] }',
    errors: ['INVALID_REQUEST', 'CLIENT_UPGRADE_REQUIRED', 'INVALID_CHALLENGE', 'CHALLENGE_USED', 'STALE_ROOT', 'POLICY_CHANGED', 'BAD_PROOF', 'FORBIDDEN', 'GATE_PAUSED', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'get-resource', group: 'Holder', method: 'GET', path: '/v1/resources/:resourceId', title: 'Read protected content', flow: 'F5', auth: 'capability',
    description: 'Returns one protected document. The current epoch, policy and pause state are read from the chain on every request, so a revocation takes effect before the grant expires. The body is plain text: render it as text.',
    response: '{ id, title, body }',
    errors: ['UNAUTHORIZED', 'CAPABILITY_EXPIRED', 'FORBIDDEN', 'STALE_ROOT', 'POLICY_CHANGED', 'GATE_PAUSED', 'NOT_FOUND', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'create-redemption', group: 'Holder', method: 'POST', path: '/v1/redemptions', title: 'Submit a redemption', flow: 'F6', auth: 'none',
    description: 'Checks the proof with the verifier contract, then queues one relayed transaction. Repeating the same request returns the same operation and never a second transaction. Keep the status token; send only its SHA-256. Where the action has `choices`, `vote` is required and must open the ticket to one of them; elsewhere it is refused.',
    request: redemptionRequest,
    response: '202 { operationId, status: "queued" }, or 200 with the existing operation',
    errors: ['INVALID_REQUEST', 'NOT_FOUND', 'NULLIFIER_USED', 'GATE_PAUSED', 'STALE_ROOT', 'ACTION_CLOSED', 'CAPACITY_REACHED', 'BAD_PROOF', 'ADMISSION_REQUIRED', 'RATE_LIMITED', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'get-redemption', group: 'Holder', method: 'GET', path: '/v1/redemptions/:operationId', title: 'Check a redemption', flow: 'F6', auth: 'status-token',
    description: 'Status of one operation: queued, submitted, reconciling, confirmed or rejected, and the stage a person sees: waiting, sent, on-chain, final or refused. Confirmed and final mean the receipt is in a finalized block. A wrong token is indistinguishable from an unknown operation.',
    response: '{ operationId, status, stage, txHash?, route?, reason? }',
    errors: ['UNAUTHORIZED', 'NOT_FOUND']
  },
  {
    id: 'get-votes', group: 'Holder', method: 'GET', path: '/v1/gates/:gateId/votes/:actionId', title: 'Read the votes of a question', flow: 'F6', auth: 'none',
    description: 'For an action whose policy has `choices`. `votes` is null until the deadline on chain has passed, for everyone, the issuer included. Afterwards it holds the opening of every finalized vote, ordered by nullifier. Compare it with the contract: `recountVotes`, or `pnpm votes:recount`.',
    response: '{ choices, closesAt, votes: [{ nullifier, choice, salt }] | null }',
    errors: ['NOT_FOUND', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'enroll', group: 'Holder', method: 'POST', path: '/v1/enrollments', title: 'Enrol with an invitation', flow: 'F2', auth: 'none',
    description: 'Exchanges a single-use invitation for a place among those waiting. This tells the issuer that whoever received the invitation now holds this commitment. Access starts after the issuer publishes. The invitation is used up only if the member is added, and repeating the same request succeeds without adding anyone twice. `memberUntil` is given to the holder here and appears nowhere public.',
    request: enrollmentRequest,
    response: '201 { gateId, status: "awaiting-issuer-publication", memberUntil }',
    errors: ['INVALID_REQUEST', 'INVITE_INVALID', 'ALREADY_ENROLLED', 'GATE_FULL', 'RATE_LIMITED']
  },
  {
    id: 'wallet-challenge', group: 'Holder', method: 'POST', path: '/v1/wallet/challenges', title: 'Get a message to sign with a wallet', flow: 'F2', auth: 'none',
    description: 'Only for gates whose `wallet` is not null. Answers with a nonce for one commitment, gate and web site, valid for ten minutes. `walletMessage` builds the text to sign from it in the Sign-In with Ethereum format. No address is asked for yet.',
    request: walletChallengeRequest,
    response: '201 { nonce, expiresAt }',
    errors: ['INVALID_REQUEST', 'NOT_FOUND', 'FORBIDDEN', 'ADMISSION_REQUIRED', 'RATE_LIMITED']
  },
  {
    id: 'wallet-enroll', group: 'Holder', method: 'POST', path: '/v1/wallet/enrollments', title: 'Enrol with a wallet', flow: 'F2', auth: 'none',
    description: 'Checks the signature (a key, or a contract wallet by ERC-1271) and the balance at one finalized block, then puts the commitment among those waiting. A message works once and is checked three times at most. A wallet brings one commitment into a gate; the same pair can come again to renew. This is the one request that shows a wallet address to the service, which keeps only a keyed hash of it for this gate.',
    request: walletEnrollmentRequest,
    response: '201 { gateId, status: "awaiting-issuer-publication", memberUntil }',
    errors: ['INVALID_REQUEST', 'INVALID_CHALLENGE', 'NOT_FOUND', 'SIGNATURE_INVALID', 'WALLET_NOT_ELIGIBLE', 'WALLET_USED', 'ALREADY_ENROLLED', 'REVOKED', 'GATE_FULL', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'door-pass', group: 'Holder', method: 'POST', path: '/v1/doors/:doorId/passes', title: 'Get a Telegram pass accepted', flow: 'F4', auth: 'none',
    description: 'Only for gates whose `door` is not null. Your client makes a random pass, proves membership for the scope of that door and UTC month, and sends the SHA-256 of the pass. The person then opens `https://t.me/<bot>?start=<pass>`. One credential lets in one account a month: an unused pass is replaced by asking again, and after it is used the answer is DOOR_USED.',
    request: doorPassRequest,
    response: '201 { expiresAt }',
    errors: ['INVALID_REQUEST', 'NOT_FOUND', 'INVALID_CHALLENGE', 'GATE_PAUSED', 'STALE_ROOT', 'BAD_PROOF', 'DOOR_USED', 'PASS_INVALID', 'ADMISSION_REQUIRED', 'RATE_LIMITED', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'telegram-webhook', group: 'Service', method: 'POST', path: '/v1/telegram/webhook', title: 'Receive updates from Telegram', flow: null, auth: 'telegram',
    description: 'Called by Telegram, never by your client. Every call has to carry the secret that `setWebhook` was given, which follows from the bot token. A repeated update does nothing. Messages that are not commands for the bot are dropped unread. An error answer makes Telegram send the update again.',
    response: '{}',
    errors: ['NOT_FOUND', 'UNAUTHORIZED', 'TELEGRAM_UNAVAILABLE']
  },
  {
    id: 'issuer-telegram', group: 'Issuer', method: 'GET', path: '/v1/issuer/telegram', title: 'Read the state of the Telegram bot', flow: null, auth: 'owner',
    description: 'Asks Telegram who the bot is and whether it sends updates to this service.',
    response: '{ configured, bot?, listening?, pending?, lastErrorAt? }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'TELEGRAM_UNAVAILABLE']
  },
  {
    id: 'issuer-telegram-webhook', group: 'Issuer', method: 'POST', path: '/v1/issuer/telegram/webhook', title: 'Register the Telegram webhook', flow: null, auth: 'owner',
    description: 'Tells Telegram to send messages and join requests to this service, with the secret described above. Safe to repeat.',
    response: '201 { bot }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'NOT_CONFIGURED', 'TELEGRAM_UNAVAILABLE']
  },
  {
    id: 'issuer-door', group: 'Issuer', method: 'GET', path: '/v1/issuer/gates/:gateId/door', title: 'Read the Telegram group of a gate', flow: null, auth: 'organiser',
    description: 'Whether a chat is connected and what the bot lacks to do its work. Gives the number of accounts it has let in, never which.',
    response: '{ available, connected, title?, public?, missing?: string[], joined?, unreachable? }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'issuer-door-connect', group: 'Issuer', method: 'POST', path: '/v1/issuer/gates/:gateId/door', title: 'Make a code that connects a Telegram group', flow: null, auth: 'organiser',
    description: 'A one-time code, valid for 30 minutes. An administrator of the chat posts `command` there, or opens `addUrl`, which adds the bot with the two rights it needs and posts the code. A gate has one chat and a chat one gate.',
    response: '201 { bot, command, addUrl, expiresAt }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND', 'DOOR_CONNECTED', 'NOT_CONFIGURED', 'TELEGRAM_UNAVAILABLE']
  },
  {
    id: 'issuer-door-remove', group: 'Issuer', method: 'POST', path: '/v1/issuer/gates/:gateId/door/remove', title: 'Disconnect a Telegram group', flow: null, auth: 'organiser',
    description: 'Forgets the chat and every account. Nobody is removed from the chat.',
    response: '{ gateId }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'issuer-wallet-rule', group: 'Issuer', method: 'GET', path: '/v1/issuer/gates/:gateId/wallet-rule', title: 'Read the wallet rule of a gate', flow: null, auth: 'organiser',
    description: 'What a wallet has to hold, and how many wallets have brought a commitment. Never which.',
    response: '{ rule: { kind, token, tokenId, minimum, amount, memberDays } | null, joined }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'issuer-wallet-rule-set', group: 'Issuer', method: 'POST', path: '/v1/issuer/gates/:gateId/wallet-rule', title: 'Set or remove the wallet rule', flow: null, auth: 'organiser',
    description: 'A minimum of tBNB (`native`), of an ERC-20 or ERC-721 token, or of one ERC-1155 id. `amount` is as people read it, for example "0.5". The token is checked on BNB testnet first. Messages asked for under an earlier rule stop working. Those already on the list stay.',
    request: walletRuleRequest,
    response: '{ rule }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND', 'TOKEN_INVALID', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'issuer-websites', group: 'Issuer', method: 'GET', path: '/v1/issuer/websites', title: 'List web sites', flow: null, auth: 'organiser',
    description: 'The sites every gate may name (`always`) and those asked for. An organiser sees their own requests, the owner everybody\u2019s.',
    response: '{ always: string[], websites: [{ id, origin, state: "waiting" | "approved" | "refused", requestedAt, organiser }] }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED']
  },
  {
    id: 'issuer-website-request', group: 'Issuer', method: 'POST', path: '/v1/issuer/websites', title: 'Ask for a web site to be allowed', flow: null, auth: 'organiser',
    description: 'An origin such as `https://members.example.org`, or `http://localhost:5173` while you develop. Once the owner approves it, you can name it in new gates. Ten at most for each organiser. Asking again changes nothing and answers with the present state.',
    request: websiteRequest,
    response: '201 { id, state }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'LIMIT_REACHED']
  },
  {
    id: 'issuer-website-decide', group: 'Issuer', method: 'POST', path: '/v1/issuer/websites/:id', title: 'Approve or refuse a web site', flow: null, auth: 'owner',
    description: 'Counts for the gates of the organiser who asked. Refusing one that was approved stops new proofs, open grants and claims from it at once.',
    request: decideWebsiteRequest,
    response: '{ id, state }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'issuer-me', group: 'Issuer', method: 'GET', path: '/v1/issuer/me', title: 'Who this key belongs to', flow: null, auth: 'helper',
    description: 'The role and name behind the key, and for an organiser the limits and how much of them is used.',
    response: '{ id, role: "owner" | "organiser" | "helper", label, limits?: { groups, publicationsPerDay, claims }, used?: { groups, publicationsPerDay, claims } }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'RATE_LIMITED']
  },
  {
    id: 'issuer-create-gate', group: 'Issuer', method: 'POST', path: '/v1/issuer/gates', title: 'Create a gate', flow: null, auth: 'organiser',
    description: 'Stores the content and first group, then queues the on-chain gate and action registrations. Gate identifiers are derived from the issuer address and the gate name. Without members the group starts with one placeholder that nobody holds a secret for, because the registry accepts no empty group. It is in no count.',
    request: createGateRequest,
    response: '202 { gateId, policyHash, root, operations: string[] }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'LIMIT_REACHED', 'NOT_CONFIGURED']
  },
  {
    id: 'issuer-gates', group: 'Issuer', method: 'GET', path: '/v1/issuer/gates', title: 'List gates', flow: null, auth: 'helper',
    description: 'The gates this key may see, with the number of people waiting. Organisers and the owner also get member counts and the latest anchored epoch; the owner also gets whose each gate is.',
    response: '{ gates: [{ gate_id, name, title, created_at, waiting, active_members?, revoked_members?, anchored_epoch?, organiser_id? }], demoSessions? }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'RATE_LIMITED']
  },
  {
    id: 'issuer-gate', group: 'Issuer', method: 'GET', path: '/v1/issuer/gates/:gateId', title: 'Read one gate', flow: null, auth: 'organiser',
    description: 'Chain state, member counts, one-use actions with redemptions counted by the contract, content hashes, epochs and transactions. `unpublished` is true when the chain does not enforce what was last published and no update is on its way.',
    response: '{ gateId, name, createdAt, issuer, policy, policyHash, chain, members: { active, waiting, revoked, limit, pendingInvites }, unpublished, pending, actions, resources, epochs, operations, gasSpentWei }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'issuer-members', group: 'Issuer', method: 'GET', path: '/v1/issuer/gates/:gateId/members', title: 'List members', flow: null, auth: 'organiser',
    description: 'Every commitment with its state (waiting, member, removed or expired), its end date and the random id of the invitation it used, and the invitations nobody has used yet. Nothing here says when anybody used the gate: the service does not know.',
    response: '{ pending, members: [{ commitment, inviteId, memberUntil, state }], invitations: [{ inviteId, expiresAt, memberDays }] }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'issuer-renew', group: 'Issuer', method: 'POST', path: '/v1/issuer/gates/:gateId/renewals', title: 'Renew memberships', flow: null, auth: 'organiser',
    description: 'Sets when memberships end, counted from today and rounded up to the end of that UTC day, or that they do not end (`null`). A commitment already removed or expired goes back to waiting and needs a publication.',
    request: renewalRequest,
    response: '{ renewed: number }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'issuer-resource', group: 'Issuer', method: 'POST', path: '/v1/issuer/gates/:gateId/resources/:resourceId', title: 'Replace protected content', flow: null, auth: 'organiser',
    description: 'Replaces the text of one protected document. Its id, title and audiences are part of the policy hashed on chain and cannot change.',
    request: updateResourceRequest,
    response: '{ sha256 }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'issuer-roots', group: 'Issuer', method: 'GET', path: '/v1/issuer/roots/:gateId', title: 'List epochs', flow: null, auth: 'organiser',
    description: 'Root history with snapshot hashes, member counts and anchoring transactions.',
    response: '{ epochs: [{ epoch, root, snapshot_hash, member_count, anchored_at, tx_hash }] }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'issuer-operations', group: 'Issuer', method: 'GET', path: '/v1/issuer/operations', title: 'List chain operations', flow: null, auth: 'organiser',
    description: 'The 50 most recent entries of the transaction outbox for the gates this key may manage, with status, reason and gas spent.',
    response: '{ operations: [{ id, kind, gate_id, status, reason, tx_hash, spent_wei, attempts, created_at, updated_at }] }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED']
  },
  {
    id: 'issuer-activity', group: 'Issuer', method: 'GET', path: '/v1/issuer/activity', title: 'Read the activity log', flow: null, auth: 'organiser',
    description: 'The 100 most recent administrative actions and who took them. An organiser sees their own groups and helpers. Visits and claims are never in it.',
    response: '{ activity: [{ at, actor, label, action, gate_id, detail }] }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED']
  },
  {
    id: 'issuer-relayers', group: 'Issuer', method: 'GET', path: '/v1/issuer/relayers', title: 'Check the relayer’s gas', flow: null, auth: 'owner',
    description: 'The balance of every relayer key, the gas budget they share, roughly how many claims that pays for, and whether each Nym relay answers and lists every key.',
    response: '{ relayers: [{ address, balanceWei, low, inFlight }], budget: { totalWei, spentWei, reservedWei, remainingWei, low }, claimsLeft, route, relays: [{ host, ok, unlisted }] }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'NOT_CONFIGURED', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'issuer-invites', group: 'Issuer', method: 'POST', path: '/v1/issuer/invites', title: 'Create invitations', flow: null, auth: 'helper',
    description: 'Single-use invitations, valid for one day unless `validDays` says otherwise. `memberDays` limits the membership they give. Only their hashes are stored. Each has a random id that is not secret and stays on the member it lets in, so that you can keep a list of names of your own.',
    request: inviteRequest,
    response: '201 { invites: string[], inviteIds: string[], expiresAt }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND', 'GATE_FULL']
  },
  {
    id: 'issuer-demo-passes', group: 'Issuer', method: 'POST', path: '/v1/issuer/demo-passes', title: 'Create reviewer passes', flow: null, auth: 'owner',
    description: 'Single-use passes into the demo capacity reserved for reviewers, valid for up to 30 days. Only their hashes are stored. Give one as `https://<app>/demo#pass=<pass>`: the fragment is never sent to the web host.',
    request: z.strictObject({ count: z.number().int().min(1).max(50), ttlHours: z.number().int().min(1).max(720) }),
    response: '201 { passes: string[], expiresAt }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'INVALID_REQUEST']
  },
  {
    id: 'issuer-publish', group: 'Issuer', method: 'POST', path: '/v1/issuer/publish', title: 'Let waiting people in', flow: null, auth: 'organiser',
    description: 'Builds the next group from everybody who is a member or waits, and queues the root update. This is the only call that admits people. One update may be pending per gate.',
    request: z.strictObject({ gateId: bytes32 }),
    response: '202 { epoch, root, operationId }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND', 'UPDATE_IN_PROGRESS', 'LIMIT_REACHED', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'issuer-revoke', group: 'Issuer', method: 'POST', path: '/v1/issuer/revocations', title: 'Revoke members', flow: null, auth: 'organiser',
    description: 'Replaces the leaves of the given commitments with zero and publishes the next epoch. People who wait stay waiting. Members are marked revoked only together with the queued update: a refused request changes nothing. Older proofs and grants stop working when the update is final. When only waiting people are removed no transaction is needed and `operationId` is null.',
    request: z.strictObject({ gateId: bytes32, commitments: z.array(decimal).min(1).max(100) }),
    response: '202 { epoch, root, operationId: string | null }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND', 'UPDATE_IN_PROGRESS', 'LIMIT_REACHED', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'issuer-pause', group: 'Issuer', method: 'POST', path: '/v1/issuer/pause', title: 'Pause or resume', flow: null, auth: 'organiser',
    description: 'Queues an on-chain pause flag. A paused gate grants nothing and accepts no redemption.',
    request: z.strictObject({ gateId: bytes32, paused: z.boolean() }),
    response: '202 { operationId }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND', 'LIMIT_REACHED']
  },
  {
    id: 'issuer-helpers', group: 'Issuer', method: 'GET', path: '/v1/issuer/helpers', title: 'List your helpers', flow: null, auth: 'organiser',
    description: 'The helpers this organiser made, with the gates each may invite to.',
    response: '{ helpers: [{ id, label, createdAt, suspended, gateIds }] }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED']
  },
  {
    id: 'issuer-helper-create', group: 'Issuer', method: 'POST', path: '/v1/issuer/helpers', title: 'Add a helper', flow: null, auth: 'organiser',
    description: 'Makes a helper for the given gates. The key is random, in this response only, and stored as a hash.',
    request: createHelperRequest,
    response: '201 { id, key }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND', 'LIMIT_REACHED']
  },
  {
    id: 'issuer-helper-change', group: 'Issuer', method: 'POST', path: '/v1/issuer/helpers/:id', title: 'Change or suspend a helper', flow: null, auth: 'organiser',
    description: 'Renames, reassigns, suspends or resumes one of your helpers. A suspension counts from the next request.',
    request: changeHelperRequest,
    response: '{ id }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'issuer-helper-key', group: 'Issuer', method: 'POST', path: '/v1/issuer/helpers/:id/key', title: 'Replace a helper’s key', flow: null, auth: 'organiser',
    description: 'Issues a new key. The old one stops working at once.',
    response: '201 { id, key }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'RATE_LIMITED', 'NOT_FOUND']
  },
  {
    id: 'issuer-organisers', group: 'Issuer', method: 'GET', path: '/v1/issuer/organisers', title: 'List organisers', flow: null, auth: 'owner',
    description: 'Every organiser with limits and use.',
    response: '{ organisers: [{ id, label, createdAt, suspended, limits, used }] }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN']
  },
  {
    id: 'issuer-organiser-create', group: 'Issuer', method: 'POST', path: '/v1/issuer/organisers', title: 'Add an organiser', flow: null, auth: 'owner',
    description: 'Makes an organiser with limits on groups, publications per day and total claim capacity. The key is random, in this response only, and stored as a hash.',
    request: createOrganiserRequest,
    response: '201 { id, key }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'INVALID_REQUEST']
  },
  {
    id: 'issuer-organiser-change', group: 'Issuer', method: 'POST', path: '/v1/issuer/organisers/:id', title: 'Change or suspend an organiser', flow: null, auth: 'owner',
    description: 'Renames, limits, suspends or resumes an organiser. A suspension counts from the next request and stops their helpers too.',
    request: changeOrganiserRequest,
    response: '{ id }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'INVALID_REQUEST', 'NOT_FOUND']
  },
  {
    id: 'issuer-organiser-key', group: 'Issuer', method: 'POST', path: '/v1/issuer/organisers/:id/key', title: 'Replace an organiser’s key', flow: null, auth: 'owner',
    description: 'Issues a new key. The old one stops working at once.',
    response: '201 { id, key }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'NOT_FOUND']
  },
  {
    id: 'issuer-transfer', group: 'Issuer', method: 'POST', path: '/v1/issuer/gates/:gateId/owner', title: 'Transfer a gate', flow: null, auth: 'owner',
    description: 'Gives a gate to another organiser, or back to the owner with `null`. Helpers of the previous organiser lose it.',
    request: transferRequest,
    response: '{ gateId, organiserId }',
    errors: ['UNAUTHORIZED', 'SUSPENDED', 'FORBIDDEN', 'INVALID_REQUEST', 'NOT_FOUND', 'LIMIT_REACHED', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'demo-create', group: 'Demo', method: 'POST', path: '/v1/demo/sessions', title: 'Start a demo session', flow: 'F2', auth: 'none',
    description: 'Creates a gate for one guided demo: the commitment you send, placed among 19 fictional members, with one protected note and one practice ticket. Keep the session token and send only its SHA-256. Without a `pass` it uses the public lane: it asks for proof of work, is limited per minute, hour and day, and leaves part of the relayer budget untouched. With a reviewer `pass` it uses the reserved lane, which the public one cannot use up.',
    request: z.strictObject({ commitment: decimal, tokenHash: z.string().regex(/^[0-9a-f]{64}$/), work: admissionWork.optional(), pass: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional() }),
    response: '202 { sessionId, gateId, actionId, expiresAt }',
    errors: ['INVALID_REQUEST', 'ADMISSION_REQUIRED', 'RATE_LIMITED', 'PASS_INVALID', 'BUDGET_EXHAUSTED', 'NOT_CONFIGURED']
  },
  {
    id: 'demo-status', group: 'Demo', method: 'GET', path: '/v1/demo/sessions/:sessionId', title: 'Check a demo session', flow: 'F2', auth: 'session',
    description: 'Stage of the session (creating, ready, revoking, revoked or failed) and its transactions. Sessions last seven days.',
    response: '{ sessionId, gateId, actionId, expiresAt, stage, operations: [{ kind, status, txHash?, reason? }] }',
    errors: ['UNAUTHORIZED', 'NOT_FOUND', 'RATE_LIMITED']
  },
  {
    id: 'demo-revoke', group: 'Demo', method: 'POST', path: '/v1/demo/sessions/:sessionId/revoke', title: 'Revoke your own demo credential', flow: 'F2', auth: 'session',
    description: 'Removes the session’s own member and publishes the next epoch of that session’s gate. No other gate or member can be named.',
    response: '202 { operationId, epoch }',
    errors: ['UNAUTHORIZED', 'NOT_FOUND', 'UPDATE_IN_PROGRESS', 'CHAIN_UNAVAILABLE']
  },
  {
    id: 'health', group: 'Service', method: 'GET', path: '/v1/health', title: 'Service health', flow: null, auth: 'none',
    description: 'Deployment identity, relayer balance, scheduled job history and the public key that signs access grants. Informational only and never an authority.',
    response: '{ chain, chainId, contracts, issuer, relayer, capabilityKey, adminConfigured, drivers, jobs }',
    errors: []
  },
  {
    id: 'internal-job', group: 'Service', method: 'POST', path: '/v1/internal/jobs/:job', title: 'Run a maintenance job', flow: null, auth: 'scheduler',
    description: 'Called by the external scheduler with its own bearer token. Jobs are reconcile, sync and cleanup. They are idempotent, leased against overlap and grant nothing.',
    response: '{ job, outcome: "ran" | "skipped", detail? }',
    errors: ['UNAUTHORIZED', 'NOT_FOUND', 'NOT_CONFIGURED']
  }
];

/** Every route the Worker serves must be documented, and nothing else. */
function checkRoutes(): void {
  const served = new Set(appRoutes());
  const documented = new Set(endpoints.map((e) => `${e.method} ${e.path}`));
  const missing = [...served].filter((r) => !documented.has(r));
  const extra = [...documented].filter((r) => !served.has(r));
  if (missing.length || extra.length) throw new Error(`API reference out of step. Undocumented: ${missing.join(', ') || 'none'}. Unknown: ${extra.join(', ') || 'none'}.`);
}
function appRoutes(): string[] {
  const prefix: Record<string, string> = { 'apps/api/src/index.ts': '', 'apps/api/src/holder.ts': '/v1', 'apps/api/src/votes.ts': '/v1', 'apps/api/src/issuer.ts': '/v1/issuer', 'apps/api/src/staff.ts': '/v1/issuer', 'apps/api/src/demo.ts': '/v1/demo', 'apps/api/src/doors.ts': '/v1', 'apps/api/src/wallet.ts': '/v1', 'apps/api/src/websites.ts': '/v1' };
  const source = Object.keys(prefix);
  return source.flatMap((file) =>
    [...read(file).matchAll(/^(app|holder|votes|issuer|staff|demo|doors|doorAdmin|wallet|walletAdmin|websiteAdmin)\.(get|post|put|patch|delete)\('([^']+)'/gm)].map((m) => `${m[2]!.toUpperCase()} ${m[1]!.endsWith('Admin') ? '/v1/issuer' : prefix[file]}${m[3]}`)
  );
}

const jsonSchema = (schema: z.ZodType) => z.toJSONSchema(schema, { target: 'draft-2020-12', unrepresentable: 'any' });

interface SdkMember { name: string; signature: string; doc: string }
interface SdkExport extends SdkMember { kind: string; members?: SdkMember[] }

function sdkReference(): SdkExport[] {
  const entry = at('packages/sdk/src/index.ts').pathname;
  const config = ts.parseJsonConfigFileContent(JSON.parse(read('packages/sdk/tsconfig.build.json')), ts.sys, at('packages/sdk/').pathname);
  const base = ts.parseConfigFileTextToJson('', read('tsconfig.base.json')).config.compilerOptions;
  const options = { ...ts.convertCompilerOptionsFromJson(base, root.pathname).options, ...config.options, noEmit: true };
  const program = ts.createProgram([entry], options);
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entry)!;
  const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
  const docOf = (symbol: ts.Symbol) => ts.displayPartsToString(symbol.getDocumentationComment(checker)).replace(/\s+/g, ' ').trim();
  const signatureOf = (symbol: ts.Symbol, node: ts.Node) => {
    const type = checker.getTypeOfSymbolAtLocation(symbol, node);
    const [call] = type.getCallSignatures();
    return call ? checker.signatureToString(call, node, flags) : checker.typeToString(type, node, flags);
  };

  return checker
    .getExportsOfModule(checker.getSymbolAtLocation(source)!)
    .map((exported): SdkExport => {
      const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      const declaration = symbol.declarations![0]!;
      const name = exported.name;
      const doc = docOf(symbol);
      const members = (type: ts.Type) =>
        type.getProperties()
          .filter((p) => !p.name.startsWith('__'))
          .map((p) => {
            // `{ readGate }` carries its documentation on the function it refers to.
            const node = p.valueDeclaration;
            const source = node && ts.isShorthandPropertyAssignment(node) ? checker.getShorthandAssignmentValueSymbol(node) : undefined;
            return { name: p.name, signature: signatureOf(p, declaration), doc: docOf(p) || (source ? docOf(source) : '') };
          });

      if (symbol.flags & ts.SymbolFlags.Function) {
        const signature = signatureOf(symbol, declaration);
        const returned = checker.getTypeOfSymbolAtLocation(symbol, declaration).getCallSignatures()[0]!.getReturnType();
        const factory = name === 'createSaesameClient' || name === 'createIssuerClient' || name === 'createPrivacyTransport';
        // A factory returns an object listed member by member below, so name the type and skip the expansion.
        const config = name === 'createPrivacyTransport' ? 'TransportConfig' : name === 'createSaesameClient' ? 'ClientConfig' : '{ transport, apiUrl, adminToken }';
        const result = name === 'createPrivacyTransport' ? 'PrivacyTransport' : name === 'createSaesameClient' ? 'SaesameClient' : 'IssuerClient';
        if (factory) return { name, kind: 'function', signature: `${name}(config: ${config}): ${result}`, doc, members: members(returned) };
        return { name, kind: 'function', signature: `${name}${signature}`, doc };
      }
      if (symbol.flags & ts.SymbolFlags.Class) return { name, kind: 'class', signature: `class ${name}`, doc };
      if (symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) {
        const type = checker.getDeclaredTypeOfSymbol(symbol);
        const objectLike = type.getProperties().length > 0 && !type.isUnion() && !(type.flags & ts.TypeFlags.StringLike);
        const text = checker.typeToString(type, declaration, flags | ts.TypeFormatFlags.InTypeAlias);
        return { name, kind: 'type', signature: objectLike ? name : text, doc, ...(objectLike ? { members: members(type) } : {}) };
      }
      return { name, kind: 'constant', signature: signatureOf(symbol, declaration), doc };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

type AbiItem = { type: string; name?: string; inputs?: readonly { name: string; type: string; indexed?: boolean }[]; outputs?: readonly { name: string; type: string }[]; stateMutability?: string };

function contractReference(name: string, file: string, abi: readonly AbiItem[]) {
  const source = read(file);
  /** The NatSpec notice written directly above a declaration. */
  const notice = (declaration: RegExp) => {
    const match = declaration.exec(source);
    if (!match) return '';
    const lines = source.slice(0, match.index).trimEnd().split('\n').filter((line) => !line.includes('@title'));
    const block: string[] = [];
    while (lines.length && lines.at(-1)!.trim().startsWith('///')) block.unshift(lines.pop()!.trim().replace(/^\/\/\/\s?/, ''));
    return block.join(' ').replace(/@(title|notice|dev|param \w+|return)\s*/g, '').replace(/\s+/g, ' ').trim();
  };
  const args = (list: AbiItem['inputs'] = []) => list.map((i) => `${i.type}${i.name ? ` ${i.name}` : ''}`).join(', ');
  const of = (kind: string) => abi.filter((i) => i.type === kind && i.name && !['eip712Domain', 'EIP712DomainChanged', 'InvalidShortString', 'StringTooLong'].includes(i.name));
  return {
    name,
    summary: notice(new RegExp(`^contract ${name}`, 'm')),
    functions: of('function')
      .filter((f) => !/^[A-Z_]+$/.test(f.name!))
      .map((f) => ({
        name: f.name!,
        signature: `${f.name}(${args(f.inputs)})${f.outputs?.length ? ` returns (${args(f.outputs)})` : ''}`,
        mutability: f.stateMutability ?? 'nonpayable',
        doc: notice(new RegExp(`function ${f.name}\\b`))
      })),
    events: of('event').map((e) => ({ signature: `${e.name}(${(e.inputs ?? []).map((i) => `${i.type}${i.indexed ? ' indexed' : ''} ${i.name}`).join(', ')})` })),
    errors: of('error').map((e) => ({ signature: `${e.name}(${args(e.inputs)})` }))
  };
}

const CLIENT_ERRORS: Array<[string, string, string]> = [
  ['ARTIFACT_MISMATCH', 'SDK', 'The proving files do not match the pinned circuit hashes.'],
  ['SNAPSHOT_INVALID', 'SDK', 'The group snapshot is malformed.'],
  ['SNAPSHOT_DIGEST_MISMATCH', 'SDK', 'The snapshot does not hash to the value anchored on chain.'],
  ['POLICY_DIGEST_MISMATCH', 'SDK', 'The policy does not hash to the value anchored on chain.'],
  ['WRONG_CHAIN', 'SDK', 'The RPC endpoint is not BNB testnet (chain 97).'],
  ['BAD_PASSPHRASE', 'SDK', 'The backup could not be opened: wrong passphrase or altered file.'],
  ['TUNNEL_UNAVAILABLE', 'Transport', 'The Nym tunnel is not ready or a request through it failed. Nothing was sent directly.'],
  ['TUNNEL_TIMEOUT', 'Transport', 'Tunnel setup or a request took too long.'],
  ['DESTINATION_NOT_ALLOWED', 'Transport', 'The URL is not HTTPS or its origin is not on the allowlist.'],
  ['REDIRECT_REFUSED', 'Transport', 'The protected origin attempted a redirect.'],
  ['RESPONSE_TOO_LARGE', 'Transport', 'The response exceeded the size limit.'],
  ['REQUEST_NOT_ALLOWED', 'Transport', 'Disallowed method or header.']
];

function build() {
  checkRoutes();
  const errors = [
    ...Object.entries(ERRORS).map(([code, [status, retryable, message]]) => ({ code, origin: 'Service', status, retryable, message })),
    ...CLIENT_ERRORS.map(([code, origin, message]) => ({ code, origin, status: null, retryable: origin === 'Transport' && code.startsWith('TUNNEL'), message }))
  ];
  for (const e of endpoints) for (const code of e.errors) if (!(code in ERRORS)) throw new Error(`${e.id}: unknown error code ${code}`);
  return {
    endpoints: endpoints.map(({ request, ...e }) => ({ ...e, ...(request ? { requestSchema: jsonSchema(request) } : {}) })),
    errors,
    schemas: {
      Policy: jsonSchema(policySchema),
      Snapshot: jsonSchema(snapshotSchema),
      MembershipProof: jsonSchema(proofSchema),
      ChallengeRequest: jsonSchema(challengeRequest),
      VerifyRequest: jsonSchema(verifyRequest),
      RedemptionRequest: jsonSchema(redemptionRequest),
      EnrollmentRequest: jsonSchema(enrollmentRequest),
      CreateGateRequest: jsonSchema(createGateRequest),
      UpdateResourceRequest: jsonSchema(updateResourceRequest)
    },
    sdk: sdkReference(),
    contracts: [
      contractReference('GateRegistry', 'packages/contracts/src/GateRegistry.sol', gateRegistryAbi as unknown as AbiItem[]),
      contractReference('ActionGate', 'packages/contracts/src/ActionGate.sol', actionGateAbi as unknown as AbiItem[])
    ]
  };
}

async function capture(): Promise<void> {
  const api = 'https://saesame-api.delealufejoel.workers.dev';
  const demo = JSON.parse(read('apps/web/src/lib/demo.json')) as { gateId: string };
  const get = async <T = Record<string, unknown>>(path: string) => (await fetch(`${api}${path}`)).json() as Promise<T>;
  const gate = await get<{ data: { epoch: number } }>(`/v1/gates/${demo.gateId}`);
  const snapshot = await get<{ members: string[] }>(`/v1/gates/${demo.gateId}/snapshots/${gate.data.epoch}`);
  snapshot.members = [...snapshot.members.slice(0, 3), `… ${snapshot.members.length - 3} more`];
  const captured = { capturedAt: new Date().toISOString(), responses: { 'get-gate': gate, 'get-snapshot': snapshot, health: await get('/v1/health') } };
  writeFileSync(at('apps/web/content/captures.json'), `${JSON.stringify(captured, null, 2)}\n`);
}

if (process.argv.includes('--capture')) await capture();

const reference = build();
const outputs: Record<string, unknown> = {
  'apps/web/content/reference.json': reference,
  'apps/web/public/reference/schemas.json': reference.schemas,
  'apps/web/public/reference/error-codes.json': reference.errors,
  'apps/web/public/reference/gate-registry.abi.json': gateRegistryAbi,
  'apps/web/public/reference/action-gate.abi.json': actionGateAbi,
  'apps/web/public/reference/deployment-bsc-testnet.json': JSON.parse(read('deployments/bsc-testnet.json')).contracts
};

mkdirSync(at('apps/web/public/reference/'), { recursive: true });
const stale: string[] = [];
for (const [path, value] of Object.entries(outputs)) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (!process.argv.includes('--check')) writeFileSync(at(path), text);
  else if (read(path) !== text) stale.push(path);
}
if (stale.length) {
  console.error(`Generated reference is out of date: ${stale.join(', ')}. Run "pnpm docs:gen".`);
  process.exit(1);
}
console.log(`reference: ${reference.endpoints.length} endpoints, ${reference.sdk.length} SDK exports, ${reference.errors.length} error codes`);
