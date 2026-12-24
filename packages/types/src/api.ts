/** Wire contract of the Worker API. Request objects are strict: unknown fields are rejected. */
import { choices, voteOpening } from './vote.ts';
import { z } from 'zod';
import { admissionWork } from './admission.ts';
import type { WalletRule } from './wallet.ts';
import { address, bytes32, decimal, commitment, fieldElement, holderNonce } from './primitives.ts';
import { LOGIN_PROTOCOL, MAX_MEMBERS } from './protocol.ts';

/** Service error codes with HTTP status, whether a retry can help, and a message. */
export const ERRORS = {
  INVALID_REQUEST: [400, false, 'The request is not valid.'],
  UNAUTHORIZED: [401, false, 'Not authorised.'],
  CAPABILITY_EXPIRED: [401, true, 'Your access expired. Prove eligibility again.'],
  FORBIDDEN: [403, false, 'This access does not allow that.'],
  ISSUER_UNTRUSTED: [403, false, 'The gate issuer does not match the trusted issuer.'],
  SUSPENDED: [403, false, 'This access key is suspended.'],
  LIMIT_REACHED: [403, false, 'This would pass a limit the owner of the service has set.'],
  NOT_FOUND: [404, false, 'Not found.'],
  BAD_PROOF: [422, false, 'The membership proof did not verify.'],
  PROOF_UNSUPPORTED: [422, false, 'This proof format is not supported.'],
  INVALID_CHALLENGE: [422, true, 'The challenge is unknown or expired. Request a new one.'],
  CHALLENGE_USED: [409, false, 'This challenge was already used.'],
  STALE_ROOT: [409, true, 'Membership changed. Refresh and prove again.'],
  POLICY_CHANGED: [409, true, 'The gate policy changed. Refresh.'],
  REVOKED: [403, false, 'This credential is not in the current group.'],
  GATE_PAUSED: [423, true, 'The issuer paused this gate.'],
  NULLIFIER_USED: [409, false, 'This credential already redeemed this action.'],
  ACTION_CLOSED: [409, false, 'This action is closed.'],
  CAPACITY_REACHED: [409, false, 'This action is full.'],
  BUDGET_EXHAUSTED: [503, false, 'The relayer reached its testnet gas budget.'],
  INVITE_INVALID: [403, false, 'The invitation is unknown or already used.'],
  RATE_LIMITED: [429, true, 'Too many requests. Try again shortly.'],
  ADMISSION_REQUIRED: [429, true, 'The service is busy. It accepts this request with a short proof of work.'],
  CLIENT_UPGRADE_REQUIRED: [426, false, 'This client uses an outdated login protocol that lets a server link your logins. Upgrade to @saesame/sdk 0.3.0 or later.'],
  ALREADY_ENROLLED: [409, false, 'This credential is already in the group.'],
  GATE_FULL: [409, false, 'This group is full.'],
  PASS_INVALID: [403, false, 'This access pass is unknown, used or expired.'],
  DOOR_USED: [409, false, 'This credential already let in a Telegram account this month.'],
  DOOR_CONNECTED: [409, false, 'This gate already has a Telegram group.'],
  SIGNATURE_INVALID: [422, false, 'The signature is not from that wallet, or not for this request.'],
  WALLET_NOT_ELIGIBLE: [403, false, 'The wallet does not hold what the gate asks for.'],
  WALLET_USED: [409, false, 'This wallet already put another credential forward for this gate.'],
  TOKEN_INVALID: [422, false, 'There is no such token at that address on BNB testnet.'],
  TELEGRAM_UNAVAILABLE: [503, true, 'Telegram did not answer. Nothing was changed.'],
  UPDATE_IN_PROGRESS: [409, true, 'A membership update is already waiting for the chain.'],
  CHAIN_UNAVAILABLE: [503, true, 'BNB testnet could not be read. Access stays closed.'],
  NOT_CONFIGURED: [503, false, 'The service is not fully configured.'],
  INTERNAL: [500, true, 'Something failed. Nothing was granted.']
} as const satisfies Record<string, readonly [number, boolean, string]>;

/** A service error code. */
export type ErrorCode = keyof typeof ERRORS;

export interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: ErrorCode; message: string; retryable: boolean; admission?: { scope: string; window: number; bits: number } };
  requestId: string;
}

export const points = z.tuple([decimal, decimal, decimal, decimal, decimal, decimal, decimal, decimal]);

export const proofSchema = z.strictObject({
  merkleTreeDepth: z.literal(10),
  merkleTreeRoot: decimal,
  nullifier: fieldElement,
  message: decimal,
  scope: decimal,
  points
});
export type MembershipProof = z.infer<typeof proofSchema>;

export const challengeRequest = z.strictObject({ gateId: bytes32, audience: z.url(), purpose: z.literal('login'), protocol: z.literal(LOGIN_PROTOCOL), work: admissionWork.optional() });
export const verifyRequest = z.strictObject({ gateId: bytes32, challengeId: bytes32, nonce: bytes32, holderNonce, audience: z.url(), proof: proofSchema });
/** A proof for a Telegram group. `passHash` is the SHA-256 of a pass that stays in the browser. */
export const doorPassRequest = z.strictObject({ gateId: bytes32, month: z.number().int().min(202601).max(999912), epoch: z.number().int().positive(), passHash: z.string().regex(/^[0-9a-f]{64}$/), proof: proofSchema, work: admissionWork.optional() });
export const redemptionRequest = z.strictObject({
  gateId: bytes32,
  actionId: bytes32,
  epoch: z.number().int().positive(),
  nullifier: fieldElement,
  ticketCommitment: bytes32,
  points,
  /** Hex SHA-256 of a status token the client generates and keeps. */
  statusHash: z.string().regex(/^[0-9a-f]{64}$/),
  /** What the ticket seals. Required where the action is a question, refused elsewhere. */
  vote: voteOpening.optional(),
  work: admissionWork.optional()
});
export const enrollmentRequest = z.strictObject({ invite: z.string().regex(/^[A-Za-z0-9_-]{43}$/), commitment });

export const createGateRequest = z.strictObject({
  name: z.string().regex(/^[a-z0-9-]{3,40}$/),
  title: z.string().min(1).max(80),
  audiences: z.array(z.url()).min(1).max(8),
  issuerStatement: z.string().min(1).max(400),
  resources: z.array(z.strictObject({ id: z.string().regex(/^[a-z0-9-]{1,64}$/), title: z.string().max(120), audiences: z.array(z.url()).min(1), body: z.string().min(1).max(32_000) })).max(16),
  actions: z
    .array(
      z
        .strictObject({ name: z.string().regex(/^[a-z0-9-]{3,40}$/), title: z.string().max(120), deadline: z.number().int().positive(), capacity: z.number().int().min(1).max(10_000), choices: choices.optional() })
        .refine((a) => !a.choices || a.capacity <= MAX_MEMBERS, 'more votes than members')
    )
    .max(8),
  /** Commitments to seed at creation. With none, the group starts with a placeholder nobody can use. */
  members: z.array(commitment).max(MAX_MEMBERS)
});

/** Single-use invitations, and how long the memberships they lead to last. */
export const inviteRequest = z.strictObject({
  gateId: bytes32,
  count: z.number().int().min(1).max(20),
  /** Days the invitation can be used. One if absent. */
  validDays: z.number().int().min(1).max(30).optional(),
  /** Days a membership lasts from the day of joining. Without an end if absent. */
  memberDays: z.number().int().min(1).max(730).optional()
});
export const renewalRequest = z.strictObject({ commitments: z.array(decimal).min(1).max(100), memberDays: z.number().int().min(1).max(730).nullable() });

/** What an organiser may use of the service. */
export const limits = z.strictObject({
  groups: z.number().int().min(0).max(1000),
  /** Membership changes and pauses written to the chain per UTC day, over all groups. */
  publicationsPerDay: z.number().int().min(0).max(1000),
  /** Places of all one-use actions of all groups together. */
  claims: z.number().int().min(0).max(1_000_000)
});
export type Limits = z.infer<typeof limits>;
/** Tells two keys apart in the list and in the activity log. */
const label = z.string().trim().min(1).max(60);
export const createOrganiserRequest = z.strictObject({ label, limits });
export const changeOrganiserRequest = z.strictObject({ label: label.optional(), limits: limits.optional(), suspended: z.boolean().optional() });
export const createHelperRequest = z.strictObject({ label, gateIds: z.array(bytes32).max(50) });
export const changeHelperRequest = z.strictObject({ label: label.optional(), gateIds: z.array(bytes32).max(50).optional(), suspended: z.boolean().optional() });
export const transferRequest = z.strictObject({ organiserId: z.string().regex(/^org_[0-9a-f]{16}$/).nullable() });

/** An origin exactly as a browser writes it. Plain http only on the developer's own machine. */
export const websiteOrigin = z.string().max(200).refine((value) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.origin !== value) return false;
  if (url.protocol === 'http:') return url.hostname === 'localhost';
  return url.protocol === 'https:' && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/.test(url.hostname);
}, 'not the origin of a public web site');
export const websiteRequest = z.strictObject({ origin: websiteOrigin });
export const decideWebsiteRequest = z.strictObject({ state: z.enum(['approved', 'refused']) });

/** A web site somebody wants to use groups on. */
export interface Website {
  id: string;
  origin: string;
  state: 'waiting' | 'approved' | 'refused';
  /** Unix time in seconds. */
  requestedAt: number;
  /** Whose groups it counts for; null is the owner of the service. */
  organiser: { id: string; label: string } | null;
}

/** New text for a protected document. Its id, title and audiences are fixed by the policy hash. */
export const updateResourceRequest = z.strictObject({ body: z.string().min(1).max(32_000) });

export interface GateView {
  gateId: `0x${string}`;
  issuer: `0x${string}`;
  epoch: number;
  root: string;
  snapshotHash: `0x${string}`;
  policyHash: `0x${string}`;
  paused: boolean;
  /** Canonical policy bytes. The holder hashes these and compares with the chain. */
  policy: string;
  actions: Array<{ id: `0x${string}`; deadline: number; capacity: number; redeemed: number }>;
  /** The Telegram group that members can join, if there is one. The service says so, not the chain. */
  door: DoorView | null;
  /** What a BNB wallet has to hold to put a card forward, or null where joining needs an invitation. */
  wallet: WalletRule | null;
}

export interface DoorView {
  id: `0x${string}`;
  /** Username of the bot that lets people in. */
  bot: string;
  /** The current UTC month, for example 202612. */
  month: number;
}

export interface DoorPassView {
  /** Unix time in seconds after which the pass no longer works. */
  expiresAt: number;
}

export interface ChallengeView {
  challengeId: `0x${string}`;
  nonce: `0x${string}`;
  expiresAt: number;
  epoch: number;
}

export interface GrantView {
  capability: string;
  expiresAt: number;
  resources: Array<{ id: string; title: string }>;
}

/** A protected document. */
export interface ResourceView {
  id: string;
  title: string;
  /** Plain text. Render as inert text, never as markup. */
  body: string;
}

/** Life cycle of a relayed transaction. */
export type RedemptionStatus = 'queued' | 'submitted' | 'confirmed' | 'rejected' | 'reconciling';
/**
 * How far a claim has got: accepted and waiting its turn, sent to BNB testnet, in a block, final, or
 * refused. A block that is not final yet can still be replaced.
 */
export type ClaimStage = 'waiting' | 'sent' | 'on-chain' | 'final' | 'refused';
/** The stage of a claim, also for services that only report a status. */
export const claimStage = (view: { status: RedemptionStatus; stage?: ClaimStage }): ClaimStage =>
  view.stage ?? (view.status === 'confirmed' ? 'final' : view.status === 'rejected' ? 'refused' : view.status === 'queued' ? 'waiting' : 'sent');
/** Status of one redemption. */
export interface RedemptionView {
  operationId: string;
  status: RedemptionStatus;
  /** Missing from services older than this field. */
  stage?: ClaimStage;
  txHash?: `0x${string}`;
  reason?: ErrorCode;
  /** How the relayer reached the chain: through the Nym mixnet, or directly. */
  route?: 'mixnet' | 'direct';
}

export { address };
