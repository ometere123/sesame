/**
 * Issuer administration for the synthetic pilot. Guarded by a single admin token whose SHA-256 is
 * the ADMIN_AUTH_SECRET. These routes hold commitments only, never identities.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { bytes32, createGateRequest, decimal } from '@saesame/types';
import { finalizedGate, rpc } from './chain.ts';
import { ApiError, now, randomToken, sameDigest, sha256Hex } from './env.ts';
import { assertNoPendingUpdate, audit, createGate, publishNextEpoch } from './gates.ts';
import { bearer, body, ok, type App } from './http.ts';
import { createOperation } from './relayer.ts';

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
