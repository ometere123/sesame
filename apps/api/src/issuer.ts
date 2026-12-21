/**
 * Issuer administration for the synthetic pilot. Guarded by a single admin token whose SHA-256 is
 * the ADMIN_AUTH_SECRET. These routes hold commitments only, never identities.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { Group } from '@semaphore-protocol/group';
import {
  actionIdFor, bytes32, createGateRequest, decimal, documentHash, encodePolicy, encodeSnapshot, gateIdFor, gateSaltFor, MAX_MEMBERS
} from '@saesame/types';
import type { Hex } from 'viem';
import { contractsOf, finalizedGate, rpc } from './chain.ts';
import { ApiError, now, randomToken, sameDigest, sha256Hex, type Env } from './env.ts';
import { bearer, body, ok, type App } from './http.ts';
import { createOperation, issuerAddress } from './relayer.ts';

export const issuer = new Hono<App>();

issuer.use('*', async (c, next) => {
  const expected = c.env.ADMIN_AUTH_SECRET;
  if (!expected) throw new ApiError('NOT_CONFIGURED');
  if (!sameDigest(await sha256Hex(bearer(c)), expected.trim().toLowerCase())) throw new ApiError('UNAUTHORIZED');
  await next();
});

const audit = (env: Env, action: string, gateId: string, detail: string) =>
  env.DB.prepare('INSERT INTO audit_log (at, action, gate_id, detail) VALUES (?1, ?2, ?3, ?4)').bind(now(), action, gateId, detail).run();

async function storeEpoch(env: Env, gateId: Hex, epoch: number, members: bigint[], root = new Group(members).root) {
  const snapshot = encodeSnapshot({ registry: contractsOf(env).registry, gateId, epoch, members });
  const snapshotHash = documentHash(snapshot);
  const objectKey = `snapshots/${gateId}/${epoch}-${snapshotHash.slice(2, 18)}.json`;
  await env.CONTENT.put(objectKey, snapshot);
  await env.DB.prepare(
    `INSERT OR REPLACE INTO epochs (gate_id, epoch, root, snapshot_hash, object_key, member_count) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
  )
    .bind(gateId, epoch, root.toString(), snapshotHash, objectKey, members.length)
    .run();
  return { root, snapshotHash };
}

/** One membership update may wait for the chain at a time. Call before changing membership. */
async function assertNoPendingUpdate(env: Env, gateId: Hex) {
  const pending = await env.DB.prepare(`SELECT 1 AS one FROM operations WHERE gate_id = ?1 AND kind IN ('create_gate','advance_root') AND status IN ('queued','submitted','reconciling')`)
    .bind(gateId)
    .first();
  if (pending) throw new ApiError('UPDATE_IN_PROGRESS');
}

/** Builds the next epoch from the current membership and queues the on-chain update. */
async function publishNextEpoch(env: Env, gateId: Hex, reason: string) {
  await assertNoPendingUpdate(env, gateId);
  const state = await finalizedGate(env, rpc(env), gateId);
  const rows = await env.DB.prepare('SELECT commitment, revoked_epoch FROM issuer_members WHERE gate_id = ?1 ORDER BY position')
    .bind(gateId)
    .all<{ commitment: string; revoked_epoch: number | null }>();
  const members = rows.results.map((r) => (r.revoked_epoch === null ? BigInt(r.commitment) : 0n));
  const epoch = state.epoch + 1;
  const root = new Group(members).root;
  if (root === state.root) throw new ApiError('INVALID_REQUEST');
  const next = await storeEpoch(env, gateId, epoch, members, root);
  const operationId = await createOperation(env, {
    kind: 'advance_root',
    gateId,
    payload: { expectedEpoch: state.epoch, nextRoot: next.root.toString(), nextSnapshotHash: next.snapshotHash }
  });
  await audit(env, reason, gateId, `epoch ${epoch}`);
  return { epoch, root: next.root.toString(), operationId };
}

issuer.post('/gates', async (c) => {
  const input = await body(c, createGateRequest, 256 * 1024);
  const allowed = new Set((c.env.APP_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()));
  if (!input.audiences.every((a) => allowed.has(a))) throw new ApiError('INVALID_REQUEST');
  if (!input.resources.every((r) => r.audiences.every((a) => input.audiences.includes(a)))) throw new ApiError('INVALID_REQUEST');
  const members = input.members.map(BigInt);
  if (members.some((m) => m === 0n) || new Set(members).size !== members.length || members.length > MAX_MEMBERS) throw new ApiError('INVALID_REQUEST');
  const address = issuerAddress(c.env);
  if (!address) throw new ApiError('NOT_CONFIGURED');
  const salt = gateSaltFor(input.name);
  const gateId = gateIdFor(address, salt);
  if (await c.env.DB.prepare('SELECT 1 AS one FROM gates WHERE gate_id = ?1 OR name = ?2').bind(gateId, input.name).first()) {
    throw new ApiError('INVALID_REQUEST');
  }

  const policy = encodePolicy({
    v: 1,
    gateId,
    name: input.title,
    audiences: input.audiences,
    resources: input.resources.map(({ id, title, audiences }) => ({ id, title, audiences })),
    actions: input.actions.map((a) => ({ id: actionIdFor(a.name), title: a.title })),
    issuerStatement: input.issuerStatement
  });
  const policyHash = documentHash(policy);

  for (const resource of input.resources) {
    const objectKey = `content/${gateId}/${resource.id}`;
    await c.env.CONTENT.put(objectKey, resource.body);
    await c.env.DB.prepare('INSERT OR REPLACE INTO resources (resource_id, gate_id, title, object_key, sha256) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(`${gateId}:${resource.id}`, gateId, resource.title, objectKey, await sha256Hex(resource.body))
      .run();
  }
  const first = await storeEpoch(c.env, gateId, 1, members);
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO gates (gate_id, name, policy, policy_hash, issuer, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(gateId, input.name, policy, policyHash, address, now()),
    ...members.map((m, position) => c.env.DB.prepare('INSERT INTO issuer_members (gate_id, position, commitment) VALUES (?1, ?2, ?3)').bind(gateId, position, m.toString()))
  ]);

  const operations = [
    await createOperation(c.env, { kind: 'create_gate', gateId, payload: { salt, root: first.root.toString(), snapshotHash: first.snapshotHash, policyHash } })
  ];
  for (const action of input.actions) {
    const actionId = actionIdFor(action.name);
    operations.push(
      await createOperation(c.env, { kind: 'register_action', gateId, actionId, payload: { actionId, deadline: action.deadline, capacity: action.capacity } })
    );
  }
  await audit(c.env, 'gate.create', gateId, `${members.length} members`);
  return ok(c, { gateId, policyHash, root: first.root.toString(), operations }, 202);
});

issuer.get('/gates', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT g.gate_id, g.name, g.created_at,
      (SELECT COUNT(*) FROM issuer_members m WHERE m.gate_id = g.gate_id AND m.revoked_epoch IS NULL) AS active_members,
      (SELECT COUNT(*) FROM issuer_members m WHERE m.gate_id = g.gate_id AND m.revoked_epoch IS NOT NULL) AS revoked_members,
      (SELECT MAX(epoch) FROM epochs e WHERE e.gate_id = g.gate_id AND e.anchored_at IS NOT NULL) AS anchored_epoch
     FROM gates g ORDER BY g.created_at`
  ).all();
  return ok(c, { gates: rows.results });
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

/** Publishes enrolments made since the last epoch. */
issuer.post('/publish', async (c) => {
  const input = await body(c, z.strictObject({ gateId: bytes32 }));
  return ok(c, await publishNextEpoch(c.env, input.gateId, 'gate.publish'), 202);
});

issuer.post('/revocations', async (c) => {
  const input = await body(c, z.strictObject({ gateId: bytes32, commitments: z.array(decimal).min(1).max(100) }));
  await assertNoPendingUpdate(c.env, input.gateId);
  const epoch = (await finalizedGate(c.env, rpc(c.env), input.gateId)).epoch + 1;
  let revoked = 0;
  for (const commitment of input.commitments) {
    const result = await c.env.DB.prepare('UPDATE issuer_members SET revoked_epoch = ?3 WHERE gate_id = ?1 AND commitment = ?2 AND revoked_epoch IS NULL')
      .bind(input.gateId, commitment, epoch)
      .run();
    revoked += result.meta.changes;
  }
  if (!revoked) throw new ApiError('NOT_FOUND');
  return ok(c, await publishNextEpoch(c.env, input.gateId, 'member.revoke'), 202);
});

issuer.post('/pause', async (c) => {
  const input = await body(c, z.strictObject({ gateId: bytes32, paused: z.boolean() }));
  const operationId = await createOperation(c.env, { kind: 'set_paused', gateId: input.gateId, payload: { paused: input.paused } });
  await audit(c.env, input.paused ? 'gate.pause' : 'gate.resume', input.gateId, '');
  return ok(c, { operationId }, 202);
});
