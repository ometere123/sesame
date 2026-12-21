/** Holder-facing routes (protected flows F2 to F6). Holders reach these only through Nym. */
import { Hono } from 'hono';
import { actionGateAbi } from '@saesame/contracts';
import {
  challengeRequest, CHAIN_ID, CHALLENGE_TTL_SECONDS, enrollmentRequest, fieldHash, loginMessage, loginScope,
  MAX_MEMBERS, policySchema, redeemMessage, redeemScope, redemptionRequest, verifyRequest, type GateView, type Policy
} from '@saesame/types';
import type { Hex } from 'viem';
import { issueCapability, verifyCapability } from './capability.ts';
import { actionState, contractsOf, finalizedGate, read, rpc, verifyProofOnChain } from './chain.ts';
import { ApiError, now, randomHex, sameDigest, sha256Hex } from './env.ts';
import { bearer, body, ok, rateLimit, type App } from './http.ts';
import { createOperation, type OperationRow } from './relayer.ts';
import { splitPoints } from './points.ts';

export const holder = new Hono<App>();

async function gateRecord(env: App['Bindings'], gateId: string) {
  const row = await env.DB.prepare('SELECT policy, policy_hash, issuer FROM gates WHERE gate_id = ?1').bind(gateId).first<{ policy: string; policy_hash: string; issuer: string }>();
  if (!row) throw new ApiError('NOT_FOUND');
  return { ...row, parsed: policySchema.parse(JSON.parse(row.policy)) as Policy };
}

const allowedOrigins = (env: App['Bindings']) => (env.APP_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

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
    actions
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
  const input = await body(c, challengeRequest);
  await rateLimit(c.env, `challenge:${input.gateId}`, 240);
  const record = await gateRecord(c.env, input.gateId);
  assertAudience(c.env, record.parsed, input.audience);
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
  const input = await body(c, verifyRequest);
  await rateLimit(c.env, `verify:${input.gateId}`, 240);
  const challenge = await c.env.DB.prepare('SELECT * FROM challenges WHERE challenge_id = ?1').bind(input.challengeId).first<{
    nonce_hash: string; gate_id: string; audience: string; policy_hash: string; epoch: number; expires_at: number; consumed_at: number | null;
  }>();
  if (!challenge || !sameDigest(challenge.nonce_hash, await sha256Hex(input.nonce)) || challenge.gate_id !== input.gateId || challenge.audience !== input.audience) {
    throw new ApiError('INVALID_CHALLENGE');
  }
  if (challenge.consumed_at !== null) throw new ApiError('CHALLENGE_USED');
  if (challenge.expires_at <= now()) throw new ApiError('INVALID_CHALLENGE');

  const record = await gateRecord(c.env, input.gateId);
  assertAudience(c.env, record.parsed, input.audience);
  const client = rpc(c.env);
  const state = await finalizedGate(c.env, client, input.gateId);
  if (state.paused) throw new ApiError('GATE_PAUSED');
  if (state.epoch !== challenge.epoch) throw new ApiError('STALE_ROOT');
  if (state.policyHash !== challenge.policy_hash || state.policyHash !== record.policy_hash) throw new ApiError('POLICY_CHANGED');

  // Expected public values come only from server state and the chain.
  const context = {
    chainId: CHAIN_ID,
    registry: contractsOf(c.env).registry,
    gateId: input.gateId,
    epoch: state.epoch,
    root: state.root,
    challengeId: input.challengeId,
    nonce: input.nonce,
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
  await rateLimit(c.env, `redeem:${input.gateId}`, 60);
  const record = await gateRecord(c.env, input.gateId);
  if (!record.parsed.actions.some((a) => a.id === input.actionId)) throw new ApiError('NOT_FOUND');
  const client = rpc(c.env);
  const state = await finalizedGate(c.env, client, input.gateId);
  const contracts = contractsOf(c.env);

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
  const duplicate = await existing();
  if (duplicate) return duplicate;

  if (state.paused) throw new ApiError('GATE_PAUSED');
  if (state.epoch !== input.epoch) throw new ApiError('STALE_ROOT');
  const spent = await read(
    client.readContract({ address: contracts.actionGate, abi: actionGateAbi, functionName: 'usedNullifier', args: [input.gateId, input.actionId, BigInt(input.nullifier)], blockNumber: state.blockNumber })
  );
  if (spent) throw new ApiError('NULLIFIER_USED');
  const action = await actionState(c.env, client, input.gateId, input.actionId, state.blockNumber);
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
  if ((open?.n ?? 0) >= 50) throw new ApiError('RATE_LIMITED');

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

holder.get('/redemptions/:operationId', async (c) => {
  const tokenHash = await sha256Hex(bearer(c));
  const row = await c.env.DB.prepare(`SELECT id, status, tx_hash, reason, status_token_hash FROM operations WHERE id = ?1 AND kind = 'redeem'`)
    .bind(c.req.param('operationId'))
    .first<{ id: string; status: string; tx_hash: string | null; reason: string | null; status_token_hash: string | null }>();
  if (!row || !row.status_token_hash || !sameDigest(row.status_token_hash, tokenHash)) throw new ApiError('NOT_FOUND');
  return ok(c, {
    operationId: row.id,
    status: row.status,
    ...(row.tx_hash ? { txHash: row.tx_hash } : {}),
    ...(row.reason ? { reason: row.reason } : {})
  });
});

/** Enrolment reveals to the issuer that this invitation now has this commitment. Disclosed in the UI. */
holder.post('/enrollments', async (c) => {
  const input = await body(c, enrollmentRequest);
  await rateLimit(c.env, 'enroll', 60);
  const commitment = BigInt(input.commitment);
  if (commitment === 0n) throw new ApiError('INVALID_REQUEST');
  const inviteHash = await sha256Hex(input.invite);
  const invite = await c.env.DB.prepare('SELECT gate_id FROM issuer_invites WHERE invite_hash = ?1 AND used_at IS NULL AND expires_at > ?2')
    .bind(inviteHash, now())
    .first<{ gate_id: string }>();
  if (!invite) throw new ApiError('INVITE_INVALID');
  const claim = await c.env.DB.prepare('UPDATE issuer_invites SET used_at = ?2 WHERE invite_hash = ?1 AND used_at IS NULL').bind(inviteHash, now()).run();
  if (claim.meta.changes !== 1) throw new ApiError('INVITE_INVALID');
  const inserted = await c.env.DB.prepare(
    `INSERT INTO issuer_members (gate_id, position, commitment)
     SELECT ?1, COALESCE(MAX(position), -1) + 1, ?2 FROM issuer_members WHERE gate_id = ?1
     HAVING COUNT(*) < ?3
     ON CONFLICT (gate_id, commitment) DO NOTHING`
  )
    .bind(invite.gate_id, commitment.toString(), MAX_MEMBERS)
    .run();
  if (inserted.meta.changes !== 1) throw new ApiError('INVITE_INVALID');
  return ok(c, { gateId: invite.gate_id, status: 'awaiting-issuer-publication' as const }, 201);
});
