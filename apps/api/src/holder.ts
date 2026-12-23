/** Holder-facing routes (protected flows F2 to F6). Holders reach these only through Nym. */
import { Hono } from 'hono';
import { actionGateAbi } from '@saesame/contracts';
import {
  challengeRequest, CHAIN_ID, CHALLENGE_TTL_SECONDS, enrollmentRequest, fieldHash, LOGIN_PROTOCOL, loginMessage, loginScope,
  MAX_MEMBERS, placeholderCommitment, policySchema, redeemMessage, redeemScope, redemptionRequest, verifyRequest, type ClaimStage, type GateView, type Policy
} from '@saesame/types';
import type { Hex } from 'viem';
import { admit, type Lanes } from './admission.ts';
import { issueCapability, verifyCapability } from './capability.ts';
import { actionState, contractsOf, finalizedGate, read, rpc, verifyProofOnChain } from './chain.ts';
import { doorOf } from './doors.ts';
import { ApiError, now, randomHex, sameDigest, sha256Hex } from './env.ts';
import { allowedOrigins, membershipEnd } from './gates.ts';
import { bearer, body, ok, rateLimit, type App } from './http.ts';
import { createOperation, type OperationRow } from './relayer.ts';
import { splitPoints } from './points.ts';

export const holder = new Hono<App>();

/** Per gate and minute. See admission.ts. */
export const CHALLENGE_LANES: Lanes = { free: 120, paid: 480, bits: 17 };
export const REDEMPTION_LANES: Lanes = { free: 30, paid: 120, bits: 17 };
/** Claims waiting for the chain at once, over all gates: about a minute's work for one relayer key. */
const MAX_OPEN_CLAIMS = 150;
/** Proofs checked against one challenge: a holder needs one, or a second after a lost answer. */
const ATTEMPTS_PER_CHALLENGE = 3;
/** One member of a practice gate can redeem once; the rest allows for rejected attempts. */
const DEMO_REDEMPTIONS_PER_GATE = 5;

async function gateRecord(env: App['Bindings'], gateId: string) {
  const row = await env.DB.prepare('SELECT policy, policy_hash, issuer FROM gates WHERE gate_id = ?1').bind(gateId).first<{ policy: string; policy_hash: string; issuer: string }>();
  if (!row) throw new ApiError('NOT_FOUND');
  return { ...row, parsed: policySchema.parse(JSON.parse(row.policy)) as Policy };
}

function assertAudience(env: App['Bindings'], policy: Policy, audience: string): void {
  if (!allowedOrigins(env).includes(audience) || !policy.audiences.includes(audience)) throw new ApiError('FORBIDDEN');
}

holder.get('/gates/:gateId', async (c) => {
  const gateId = c.req.param('gateId') as Hex;
  const record = await gateRecord(c.env, gateId);
  const client = rpc(c.env);
  const state = await finalizedGate(c.env, client, gateId);
  const actions = await Promise.all(
    record.parsed.actions.map(async (a) => ({ id: a.id, ...(await actionState(c.env, client, gateId, a.id, state.blockNumber)) }))
  );
  return ok<GateView>(c, {
    gateId,
    issuer: state.issuer,
    epoch: state.epoch,
    root: state.root.toString(),
    snapshotHash: state.snapshotHash,
    policyHash: state.policyHash,
    paused: state.paused,
    policy: record.policy,
    actions,
    door: await doorOf(c.env, gateId)
  });
});

/** The same bytes for every caller. No index, commitment or holder parameter exists. */
holder.get('/gates/:gateId/snapshots/:epoch', async (c) => {
  const epoch = Number(c.req.param('epoch'));
  if (!Number.isInteger(epoch) || epoch < 1) throw new ApiError('INVALID_REQUEST');
  const row = await c.env.DB.prepare('SELECT object_key FROM epochs WHERE gate_id = ?1 AND epoch = ?2').bind(c.req.param('gateId'), epoch).first<{ object_key: string }>();
  const object = row && (await c.env.CONTENT.get(row.object_key));
  if (!object) throw new ApiError('NOT_FOUND');
  return c.body(await object.text(), 200, { 'content-type': 'application/json' });
});

holder.post('/challenges', async (c) => {
  // An old client is told before it builds a proof that would be linkable.
  const input = await body(c, challengeRequest, undefined, (value) => value.protocol !== LOGIN_PROTOCOL);
  // Cheap checks first: a request for nothing real takes nobody's place.
  const record = await gateRecord(c.env, input.gateId);
  assertAudience(c.env, record.parsed, input.audience);
  await admit(c.env, `challenge:${input.gateId}`, CHALLENGE_LANES, input.work);
  const state = await finalizedGate(c.env, rpc(c.env), input.gateId);
  if (state.paused) throw new ApiError('GATE_PAUSED');
  if (state.policyHash !== record.policy_hash) throw new ApiError('POLICY_CHANGED');

  const challengeId = randomHex(32);
  const nonce = randomHex(32);
  const expiresAt = now() + CHALLENGE_TTL_SECONDS;
  await c.env.DB.prepare(
    `INSERT INTO challenges (challenge_id, nonce_hash, gate_id, audience, purpose, policy_hash, epoch, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
  )
    .bind(challengeId, await sha256Hex(nonce), input.gateId, input.audience, input.purpose, state.policyHash, state.epoch, expiresAt)
    .run();
  return ok(c, { challengeId, nonce, expiresAt, epoch: state.epoch }, 201);
});

holder.post('/verify', async (c) => {
  const input = await body(c, verifyRequest, undefined, (value) => value.holderNonce === undefined && value.proof !== undefined);
  const challenge = await c.env.DB.prepare('SELECT * FROM challenges WHERE challenge_id = ?1').bind(input.challengeId).first<{
    nonce_hash: string; gate_id: string; audience: string; policy_hash: string; epoch: number; expires_at: number; consumed_at: number | null;
  }>();
  if (!challenge || !sameDigest(challenge.nonce_hash, await sha256Hex(input.nonce)) || challenge.gate_id !== input.gateId || challenge.audience !== input.audience) {
    throw new ApiError('INVALID_CHALLENGE');
  }
  if (challenge.consumed_at !== null) throw new ApiError('CHALLENGE_USED');
  if (challenge.expires_at <= now()) throw new ApiError('INVALID_CHALLENGE');
  // Verification capacity is bounded per challenge, so nobody can use up what belongs to others.
  const attempt = await c.env.DB.prepare('UPDATE challenges SET attempts = attempts + 1 WHERE challenge_id = ?1 AND consumed_at IS NULL AND attempts < ?2')
    .bind(input.challengeId, ATTEMPTS_PER_CHALLENGE)
    .run();
  if (attempt.meta.changes !== 1) throw new ApiError('CHALLENGE_USED');

  const record = await gateRecord(c.env, input.gateId);
  assertAudience(c.env, record.parsed, input.audience);
  const client = rpc(c.env);
  const state = await finalizedGate(c.env, client, input.gateId);
  if (state.paused) throw new ApiError('GATE_PAUSED');
  if (state.epoch !== challenge.epoch) throw new ApiError('STALE_ROOT');
  if (state.policyHash !== challenge.policy_hash || state.policyHash !== record.policy_hash) throw new ApiError('POLICY_CHANGED');

  // Expected public values come from server state and the chain, plus the holder's own randomness,
  // which the proof must have been built with.
  const context = {
    chainId: CHAIN_ID,
    registry: contractsOf(c.env).registry,
    gateId: input.gateId,
    epoch: state.epoch,
    root: state.root,
    challengeId: input.challengeId,
    nonce: input.nonce,
    holderNonce: input.holderNonce,
    audience: input.audience,
    expiresAt: challenge.expires_at
  };
  const scope = loginScope(context);
  const message = loginMessage(context);
  if (BigInt(input.proof.merkleTreeRoot) !== state.root) throw new ApiError('STALE_ROOT');
  if (BigInt(input.proof.scope) !== scope || BigInt(input.proof.message) !== message) throw new ApiError('BAD_PROOF');
  const valid = await verifyProofOnChain(c.env, client, state.blockNumber, splitPoints(input.proof.points), [
    state.root,
    BigInt(input.proof.nullifier),
    fieldHash(message),
    fieldHash(scope)
  ]);
  if (!valid) throw new ApiError('BAD_PROOF');

  // Linearisation point: exactly one concurrent request can consume the challenge.
  const claim = await c.env.DB.prepare('UPDATE challenges SET consumed_at = ?1 WHERE challenge_id = ?2 AND consumed_at IS NULL AND expires_at > ?1')
    .bind(now(), input.challengeId)
    .run();
  if (claim.meta.changes !== 1) throw new ApiError('CHALLENGE_USED');

  const resources = record.parsed.resources.filter((r) => r.audiences.includes(input.audience));
  const grant = await issueCapability(c.env, {
    audience: input.audience,
    gateId: input.gateId,
    epoch: state.epoch,
    policyHash: state.policyHash,
    resources: resources.map((r) => r.id)
  });
  return ok(c, { capability: grant.token, expiresAt: grant.expiresAt, resources: resources.map((r) => ({ id: r.id, title: r.title })) });
});

holder.get('/resources/:resourceId', async (c) => {
  const grant = await verifyCapability(c.env, bearer(c));
  const resourceId = c.req.param('resourceId');
  if (!grant.resources.includes(resourceId) || !allowedOrigins(c.env).includes(grant.audience)) throw new ApiError('FORBIDDEN');
  // Current finalized chain state is checked on every read, not just expiry.
  const state = await finalizedGate(c.env, rpc(c.env), grant.gateId as Hex);
  if (state.paused) throw new ApiError('GATE_PAUSED');
  if (state.epoch !== grant.epoch) throw new ApiError('STALE_ROOT');
  if (state.policyHash !== grant.policyHash) throw new ApiError('POLICY_CHANGED');
  const row = await c.env.DB.prepare('SELECT title, object_key, sha256 FROM resources WHERE resource_id = ?1 AND gate_id = ?2')
    .bind(`${grant.gateId}:${resourceId}`, grant.gateId)
    .first<{ title: string; object_key: string; sha256: string }>();
  const object = row && (await c.env.CONTENT.get(row.object_key));
  if (!row || !object) throw new ApiError('NOT_FOUND');
  const text = await object.text();
  if ((await sha256Hex(text)) !== row.sha256) throw new ApiError('INTERNAL');
  return ok(c, { id: resourceId, title: row.title, body: text });
});

holder.post('/redemptions', async (c) => {
  const input = await body(c, redemptionRequest);
  const record = await gateRecord(c.env, input.gateId);
  if (!record.parsed.actions.some((a) => a.id === input.actionId)) throw new ApiError('NOT_FOUND');

  // The client keeps the status token; only its hash arrives here. A copied proof cannot claim it.
  const statusHash = input.statusHash;
  const existing = async () => {
    const row = await c.env.DB.prepare(
      `SELECT * FROM operations WHERE kind = 'redeem' AND gate_id = ?1 AND action_id = ?2 AND nullifier = ?3 AND status <> 'rejected'`
    )
      .bind(input.gateId, input.actionId, input.nullifier)
      .first<OperationRow>();
    if (!row) return null;
    if (row.ticket_commitment !== input.ticketCommitment || !row.status_token_hash || !sameDigest(row.status_token_hash, statusHash)) {
      throw new ApiError('NULLIFIER_USED');
    }
    // The same request again: hand back the existing operation, never a second transaction.
    return ok(c, { operationId: row.id, status: row.status }, 200);
  };
  // Answered from the database alone, so a holder's safe retry costs no capacity.
  const duplicate = await existing();
  if (duplicate) return duplicate;
  await assertDemoAllowance(c.env, input.gateId);
  await admit(c.env, `redeem:${input.gateId}`, REDEMPTION_LANES, input.work);

  const client = rpc(c.env);
  const state = await finalizedGate(c.env, client, input.gateId);
  const contracts = contractsOf(c.env);
  if (state.paused) throw new ApiError('GATE_PAUSED');
  if (state.epoch !== input.epoch) throw new ApiError('STALE_ROOT');
  const [spent, action] = await Promise.all([
    read(client.readContract({ address: contracts.actionGate, abi: actionGateAbi, functionName: 'usedNullifier', args: [input.gateId, input.actionId, BigInt(input.nullifier)], blockNumber: state.blockNumber })),
    actionState(c.env, client, input.gateId, input.actionId, state.blockNumber)
  ]);
  if (spent) throw new ApiError('NULLIFIER_USED');
  if (action.deadline <= now()) throw new ApiError('ACTION_CLOSED');
  if (action.redeemed >= action.capacity) throw new ApiError('CAPACITY_REACHED');

  const context = {
    chainId: CHAIN_ID,
    actionGate: contracts.actionGate,
    gateId: input.gateId,
    actionId: input.actionId,
    epoch: state.epoch,
    root: state.root,
    ticketCommitment: input.ticketCommitment,
    deadline: action.deadline
  };
  // Reject bad proofs before any gas is spent.
  const valid = await verifyProofOnChain(c.env, client, state.blockNumber, splitPoints(input.points), [
    state.root,
    BigInt(input.nullifier),
    fieldHash(redeemMessage(context)),
    fieldHash(redeemScope(context))
  ]);
  if (!valid) throw new ApiError('BAD_PROOF');

  const open = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM operations WHERE kind = 'redeem' AND status IN ('queued','submitted','reconciling')`).first<{ n: number }>();
  if ((open?.n ?? 0) >= MAX_OPEN_CLAIMS) throw new ApiError('RATE_LIMITED');

  try {
    const operationId = await createOperation(c.env, {
      kind: 'redeem',
      gateId: input.gateId,
      actionId: input.actionId,
      nullifier: input.nullifier,
      ticketCommitment: input.ticketCommitment,
      statusTokenHash: statusHash,
      payload: { actionId: input.actionId, epoch: input.epoch, nullifier: input.nullifier, ticketCommitment: input.ticketCommitment, points: [...input.points] }
    });
    return ok(c, { operationId, status: 'queued' as const }, 202);
  } catch (error) {
    // The unique index settles a concurrent submission.
    const winner = await existing();
    if (winner) return winner;
    throw error;
  }
});

/** How far a claim has got, in the steps a person sees. */
const stageOf = (row: { status: string; tx_hash: string | null; mined_at: number | null }): ClaimStage =>
  row.status === 'confirmed' ? 'final' : row.status === 'rejected' ? 'refused' : row.mined_at ? 'on-chain' : row.tx_hash ? 'sent' : 'waiting';

holder.get('/redemptions/:operationId', async (c) => {
  const tokenHash = await sha256Hex(bearer(c));
  const row = await c.env.DB.prepare(`SELECT id, status, tx_hash, mined_at, reason, route, status_token_hash FROM operations WHERE id = ?1 AND kind = 'redeem'`)
    .bind(c.req.param('operationId'))
    .first<{ id: string; status: string; tx_hash: string | null; mined_at: number | null; reason: string | null; route: string | null; status_token_hash: string | null }>();
  if (!row || !row.status_token_hash || !sameDigest(row.status_token_hash, tokenHash)) throw new ApiError('NOT_FOUND');
  return ok(c, {
    operationId: row.id,
    status: row.status,
    stage: stageOf(row),
    ...(row.tx_hash ? { txHash: row.tx_hash } : {}),
    // How the relayer's calls for this transaction reached the chain.
    ...(row.route ? { route: row.route } : {}),
    ...(row.reason ? { reason: row.reason } : {})
  });
});

/** Practice gates are paid for by the public demo budget, so each may send only a few redemptions. */
async function assertDemoAllowance(env: App['Bindings'], gateId: string): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM operations WHERE gate_id = ?1 AND kind = 'redeem' AND EXISTS (SELECT 1 FROM demo_sessions WHERE gate_id = ?1)`
  )
    .bind(gateId)
    .first<{ n: number }>();
  if ((row?.n ?? 0) >= DEMO_REDEMPTIONS_PER_GATE) throw new ApiError('CAPACITY_REACHED');
}

/**
 * Trades an invitation for a place among those who wait for the organiser. An invitation also
 * renews a membership that ends, and lets back in a card that was removed. It reveals to the
 * organiser that this invitation now has this commitment, which the interface says.
 *
 * The invitation is claimed and the member added in one transaction: if adding fails, the
 * invitation is still good, and one invitation can never add two members.
 */
holder.post('/enrollments', async (c) => {
  const input = await body(c, enrollmentRequest);
  const commitment = BigInt(input.commitment).toString();
  const inviteHash = await sha256Hex(input.invite);
  const invite = await c.env.DB.prepare('SELECT gate_id, used_at, expires_at, member_days FROM issuer_invites WHERE invite_hash = ?1')
    .bind(inviteHash)
    .first<{ gate_id: Hex; used_at: number | null; expires_at: number; member_days: number | null }>();
  if (!invite || invite.expires_at <= now()) throw new ApiError('INVITE_INVALID');
  // Nobody can hold it, so nobody may take its place in the list either.
  if (commitment === placeholderCommitment(invite.gate_id).toString()) throw new ApiError('INVALID_REQUEST');
  const member = () =>
    c.env.DB.prepare('SELECT revoked_epoch, expires_at FROM issuer_members WHERE gate_id = ?1 AND commitment = ?2')
      .bind(invite.gate_id, commitment)
      .first<{ revoked_epoch: number | null; expires_at: number | null }>();
  const done = (memberUntil: number | null) => ok(c, { gateId: invite.gate_id, status: 'awaiting-issuer-publication' as const, memberUntil }, 201);
  // A retry after a lost answer: this invitation is spent and this credential is in. Nothing changes.
  const repeated = async () => {
    const row = await member();
    if (row && row.revoked_epoch === null) return done(row.expires_at);
    throw new ApiError('INVITE_INVALID');
  };
  if (invite.used_at !== null) return repeated();
  await rateLimit(c.env, `enroll:${invite.gate_id}`, 120);

  const claim = randomHex(16);
  const at = now();
  const memberUntil = invite.member_days === null ? null : membershipEnd(invite.member_days);
  const [claimed] = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE issuer_invites SET used_at = ?2, claim = ?3
       WHERE invite_hash = ?1 AND used_at IS NULL AND expires_at > ?2
         AND ((SELECT COUNT(*) FROM issuer_members m WHERE m.gate_id = issuer_invites.gate_id) < ?4
           OR EXISTS (SELECT 1 FROM issuer_members m WHERE m.gate_id = issuer_invites.gate_id AND m.commitment = ?5))
         AND NOT EXISTS (SELECT 1 FROM issuer_members m WHERE m.gate_id = issuer_invites.gate_id AND m.commitment = ?5 AND m.revoked_epoch IS NULL AND m.expires_at IS NULL)`
    ).bind(inviteHash, at, claim, MAX_MEMBERS, commitment),
    c.env.DB.prepare(
      `INSERT INTO issuer_members (gate_id, position, commitment, invite_id, expires_at)
       SELECT i.gate_id, (SELECT COALESCE(MAX(position), -1) + 1 FROM issuer_members m WHERE m.gate_id = i.gate_id), ?3, i.invite_id, ?4
       FROM issuer_invites i WHERE i.invite_hash = ?1 AND i.claim = ?2
       ON CONFLICT (gate_id, commitment) DO UPDATE SET
         readmit = CASE WHEN revoked_epoch IS NULL THEN readmit ELSE 1 END, revoked_epoch = NULL, invite_id = excluded.invite_id, expires_at = excluded.expires_at`
    ).bind(inviteHash, claim, commitment, memberUntil),
    // A publication under way must notice somebody it had counted as gone.
    c.env.DB.prepare(
      `UPDATE gates SET member_version = member_version + 1
       WHERE gate_id = ?3 AND EXISTS (SELECT 1 FROM issuer_invites WHERE invite_hash = ?1 AND claim = ?2)
         AND EXISTS (SELECT 1 FROM issuer_members WHERE gate_id = ?3 AND commitment = ?4 AND readmit = 1)`
    ).bind(inviteHash, claim, invite.gate_id, commitment)
  ]);
  if (claimed!.meta.changes === 1) return done(memberUntil);

  // Nothing was written. Say why, and leave the invitation as it was.
  if (await member()) {
    const current = await c.env.DB.prepare('SELECT used_at FROM issuer_invites WHERE invite_hash = ?1').bind(inviteHash).first<{ used_at: number | null }>();
    if (current?.used_at !== null) return repeated();
    throw new ApiError('ALREADY_ENROLLED');
  }
  const size = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM issuer_members WHERE gate_id = ?1').bind(invite.gate_id).first<{ n: number }>();
  throw new ApiError((size?.n ?? 0) >= MAX_MEMBERS ? 'GATE_FULL' : 'INVITE_INVALID');
});
