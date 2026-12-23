/**
 * Issuer administration for the synthetic testnet data. Guarded by a single admin token whose SHA-256 is
 * the ADMIN_AUTH_SECRET. These routes hold commitments only, never identities.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { Group } from '@semaphore-protocol/group';
import type { Hex } from 'viem';
import { bytes32, createGateRequest, decimal, MAX_MEMBERS, updateResourceRequest, type Policy } from '@saesame/types';
import { actionState, finalizedGate, rpc } from './chain.ts';
import { ApiError, now, randomHex, randomToken, sameDigest, sha256Hex } from './env.ts';
import { audit, createGate, publishNextEpoch } from './gates.ts';
import { bearer, body, ok, type App } from './http.ts';
import { createOperation, relayerFunds } from './relayer.ts';

export const issuer = new Hono<App>();

issuer.use('*', async (c, next) => {
  const expected = c.env.ADMIN_AUTH_SECRET;
  if (!expected) throw new ApiError('NOT_CONFIGURED');
  if (!sameDigest(await sha256Hex(bearer(c)), expected.trim().toLowerCase())) throw new ApiError('UNAUTHORIZED');
  await next();
});

issuer.post('/gates', async (c) => {
  const input = await body(c, createGateRequest, 256 * 1024);
  const { gateId, policyHash, root, operations } = await createGate(c.env, { ...input, members: input.members.map(BigInt) });
  return ok(c, { gateId, policyHash, root, operations }, 202);
});

issuer.get('/gates', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT g.gate_id, g.name, g.created_at,
      (SELECT COUNT(*) FROM issuer_members m WHERE m.gate_id = g.gate_id AND m.revoked_epoch IS NULL) AS active_members,
      (SELECT COUNT(*) FROM issuer_members m WHERE m.gate_id = g.gate_id AND m.revoked_epoch IS NOT NULL) AS revoked_members,
      (SELECT MAX(epoch) FROM epochs e WHERE e.gate_id = g.gate_id AND e.anchored_at IS NOT NULL) AS anchored_epoch
     FROM gates g WHERE g.gate_id NOT IN (SELECT gate_id FROM demo_sessions) ORDER BY g.created_at`
  ).all();
  const demo = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM demo_sessions').first<{ n: number }>();
  return ok(c, { gates: rows.results, demoSessions: demo?.n ?? 0 });
});

/**
 * One gate in full. Counts and chain state only: nothing here links a member to any use of the
 * gate, because the service never records such a link.
 */
issuer.get('/gates/:gateId', async (c) => {
  const id = bytes32.safeParse(c.req.param('gateId'));
  if (!id.success) throw new ApiError('INVALID_REQUEST');
  const gateId = id.data as Hex;
  const gate = await c.env.DB.prepare('SELECT name, policy, policy_hash, issuer, created_at FROM gates WHERE gate_id = ?1')
    .bind(gateId)
    .first<{ name: string; policy: string; policy_hash: string; issuer: string; created_at: number }>();
  if (!gate) throw new ApiError('NOT_FOUND');
  const policy = JSON.parse(gate.policy) as Policy;

  const client = rpc(c.env);
  // A gate whose creation has not finalized yet is not an error.
  const chain = await finalizedGate(c.env, client, gateId).catch((error: unknown) => {
    if (error instanceof ApiError && error.code === 'NOT_FOUND') return null;
    throw error;
  });
  const actions = await Promise.all(
    policy.actions.map(async (action) => {
      const state = chain ? await actionState(c.env, client, gateId, action.id as Hex, chain.blockNumber) : null;
      return { ...action, deadline: state?.deadline || null, capacity: state?.capacity || null, redeemed: state?.redeemed ?? 0 };
    })
  );

  const rows = await c.env.DB.prepare('SELECT commitment, revoked_epoch FROM issuer_members WHERE gate_id = ?1 ORDER BY position')
    .bind(gateId)
    .all<{ commitment: string; revoked_epoch: number | null }>();
  const revoked = rows.results.filter((r) => r.revoked_epoch !== null).length;
  const intended = new Group(rows.results.map((r) => (r.revoked_epoch === null ? BigInt(r.commitment) : 0n))).root;
  const pending = await c.env.DB.prepare(`SELECT 1 AS one FROM operations WHERE gate_id = ?1 AND kind IN ('create_gate','advance_root') AND status IN ('queued','submitted','reconciling')`).bind(gateId).first();
  const invites = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM issuer_invites WHERE gate_id = ?1 AND used_at IS NULL AND expires_at > ?2').bind(gateId, now()).first<{ n: number }>();
  const epochs = await c.env.DB.prepare('SELECT epoch, root, snapshot_hash, member_count, anchored_at, tx_hash FROM epochs WHERE gate_id = ?1 ORDER BY epoch DESC LIMIT 50').bind(gateId).all();
  const resources = await c.env.DB.prepare('SELECT resource_id, sha256 FROM resources WHERE gate_id = ?1').bind(gateId).all<{ resource_id: string; sha256: string }>();
  const operations = await c.env.DB.prepare('SELECT id, kind, gate_id, status, reason, tx_hash, spent_wei, attempts, created_at, updated_at FROM operations WHERE gate_id = ?1 ORDER BY seq DESC LIMIT 50').bind(gateId).all();
  const spent = await c.env.DB.prepare('SELECT spent_wei FROM operations WHERE gate_id = ?1 AND spent_wei IS NOT NULL').bind(gateId).all<{ spent_wei: string }>();

  return ok(c, {
    gateId,
    name: gate.name,
    createdAt: gate.created_at,
    issuer: gate.issuer,
    policy,
    policyHash: gate.policy_hash,
    chain: chain && { epoch: chain.epoch, root: chain.root.toString(), paused: chain.paused },
    members: { active: rows.results.length - revoked, revoked, limit: MAX_MEMBERS, pendingInvites: invites?.n ?? 0 },
    // True when the stored membership is not what the chain enforces and nothing is on its way.
    unpublished: chain !== null && !pending && intended !== chain.root,
    pending: Boolean(pending),
    actions,
    resources: policy.resources.map((r) => ({ ...r, sha256: resources.results.find((row) => row.resource_id === `${gateId}:${r.id}`)?.sha256 ?? null })),
    epochs: epochs.results,
    operations: operations.results,
    gasSpentWei: spent.results.reduce((total, r) => total + BigInt(r.spent_wei), 0n).toString()
  });
});

/** Replaces a protected document. The policy, and so the chain, is unchanged. */
issuer.post('/gates/:gateId/resources/:resourceId', async (c) => {
  const gateId = c.req.param('gateId');
  const key = `${gateId}:${c.req.param('resourceId')}`;
  const input = await body(c, updateResourceRequest, 64 * 1024);
  const row = await c.env.DB.prepare('SELECT object_key FROM resources WHERE resource_id = ?1 AND gate_id = ?2').bind(key, gateId).first<{ object_key: string }>();
  if (!row) throw new ApiError('NOT_FOUND');
  const sha256 = await sha256Hex(input.body);
  // A new object first, then one row change: a reader sees the old text or the new, never a mix.
  // Each write gets its own name, so removing the replaced one cannot remove another edit's file.
  const objectKey = `content/${gateId}/${c.req.param('resourceId')}-${randomHex(16).slice(2)}`;
  await c.env.CONTENT.put(objectKey, input.body);
  await c.env.DB.prepare('UPDATE resources SET object_key = ?2, sha256 = ?3 WHERE resource_id = ?1').bind(key, objectKey, sha256).run();
  await c.env.CONTENT.delete(row.object_key);
  await audit(c.env, 'resource.update', gateId, c.req.param('resourceId'));
  return ok(c, { sha256 });
});

issuer.get('/roots/:gateId', async (c) => {
  const rows = await c.env.DB.prepare('SELECT epoch, root, snapshot_hash, member_count, anchored_at, tx_hash FROM epochs WHERE gate_id = ?1 ORDER BY epoch')
    .bind(c.req.param('gateId'))
    .all();
  return ok(c, { epochs: rows.results });
});

issuer.get('/operations', async (c) => {
  const rows = await c.env.DB.prepare('SELECT id, kind, gate_id, status, reason, tx_hash, spent_wei, attempts, created_at, updated_at FROM operations ORDER BY seq DESC LIMIT 50').all();
  return ok(c, { operations: rows.results });
});

/** What pays for the chain: relayer balances, the shared gas budget and the relays. */
issuer.get('/relayers', async (c) => ok(c, await relayerFunds(c.env, rpc(c.env))));

issuer.post('/invites', async (c) => {
  const input = await body(c, z.strictObject({ gateId: bytes32, count: z.number().int().min(1).max(20) }));
  const invites: string[] = [];
  for (let i = 0; i < input.count; i++) {
    const token = randomToken();
    await c.env.DB.prepare('INSERT INTO issuer_invites (invite_hash, gate_id, expires_at) VALUES (?1, ?2, ?3)')
      .bind(await sha256Hex(token), input.gateId, now() + 86_400)
      .run();
    invites.push(token);
  }
  await audit(c.env, 'invite.create', input.gateId, `${input.count}`);
  return ok(c, { invites }, 201);
});

/**
 * Single-use passes into the demo capacity reserved for reviewers. Each is shown once, here; only
 * its hash is stored. It admits one practice session and nothing else.
 */
issuer.post('/demo-passes', async (c) => {
  const input = await body(c, z.strictObject({ count: z.number().int().min(1).max(50), ttlHours: z.number().int().min(1).max(720) }));
  const expiresAt = now() + input.ttlHours * 3600;
  const passes = Array.from({ length: input.count }, () => randomToken());
  const hashes = await Promise.all(passes.map((p) => sha256Hex(p)));
  await c.env.DB.batch(hashes.map((hash) => c.env.DB.prepare('INSERT INTO demo_passes (pass_hash, expires_at) VALUES (?1, ?2)').bind(hash, expiresAt)));
  await audit(c.env, 'demo.passes', '', `${input.count}`);
  return ok(c, { passes, expiresAt }, 201);
});

/** Publishes enrolments made since the last epoch. */
issuer.post('/publish', async (c) => {
  const input = await body(c, z.strictObject({ gateId: bytes32 }));
  return ok(c, await publishNextEpoch(c.env, input.gateId, 'gate.publish'), 202);
});

/** All or nothing: members are marked revoked only together with the root that removes them. */
issuer.post('/revocations', async (c) => {
  const input = await body(c, z.strictObject({ gateId: bytes32, commitments: z.array(decimal).min(1).max(100) }));
  return ok(c, await publishNextEpoch(c.env, input.gateId, 'member.revoke', { revoke: input.commitments }), 202);
});

issuer.post('/pause', async (c) => {
  const input = await body(c, z.strictObject({ gateId: bytes32, paused: z.boolean() }));
  const operationId = await createOperation(c.env, { kind: 'set_paused', gateId: input.gateId, payload: { paused: input.paused } });
  await audit(c.env, input.paused ? 'gate.pause' : 'gate.resume', input.gateId, '');
  return ok(c, { operationId }, 202);
});
