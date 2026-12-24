/**
 * Administration of groups by the owner of the service, by organisers and by helpers. Who may do
 * what is in access.ts. These routes hold commitments only, never identities.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import type { Hex } from 'viem';
import { bytes32, createGateRequest, decimal, inviteRequest, MAX_MEMBERS, renewalRequest, updateResourceRequest, type Policy } from '@saesame/types';
import { gateFor, identifyCaller, only, visibleGates } from './access.ts';
import { actionState, finalizedGate, rpc } from './chain.ts';
import { doorAdmin } from './doors.ts';
import { ApiError, now, randomHex, randomToken, sha256Hex } from './env.ts';
import { audit, auditEntry, createGate, expectedRoot, publishedLeaves, publishNextEpoch, renewMembers, shownName, usage, waits, withinDailyLimit } from './gates.ts';
import { body, ok, type App } from './http.ts';
import { newOperation, relayerFunds, wake } from './relayer.ts';
import { staff } from './staff.ts';
import { walletAdmin } from './wallet.ts';
import { websiteAdmin } from './websites.ts';

export const issuer = new Hono<App>();

issuer.use('*', identifyCaller);
issuer.route('/', staff);
issuer.route('/', doorAdmin);
issuer.route('/', walletAdmin);
issuer.route('/', websiteAdmin);

/** Who this key belongs to and what it may use. */
issuer.get('/me', async (c) => {
  const actor = only(c, 'owner', 'organiser', 'helper');
  return ok(c, {
    id: actor.id,
    role: actor.role,
    label: actor.label,
    ...(actor.limits ? { limits: actor.limits, used: await usage(c.env, actor.id) } : {})
  });
});

issuer.post('/gates', async (c) => {
  const actor = only(c, 'owner', 'organiser');
  const input = await body(c, createGateRequest, 256 * 1024);
  const { gateId, policyHash, root, operations } = await createGate(c.env, { ...input, members: input.members.map(BigInt), actor: actor.id, organiserId: actor.organiserId });
  return ok(c, { gateId, policyHash, root, operations }, 202);
});

/** Helpers see which groups they may invite to and how many people wait, and nothing else. */
issuer.get('/gates', async (c) => {
  const actor = only(c, 'owner', 'organiser', 'helper');
  const rows = await c.env.DB.prepare(
    `WITH mine AS MATERIALIZED (
       SELECT g.gate_id, g.name, json_extract(g.policy, '$.name') AS title, g.created_at, g.organiser_id, ${publishedLeaves('g.gate_id')} AS leaves
       FROM gates g WHERE ${visibleGates(actor)} AND g.gate_id NOT IN (SELECT gate_id FROM demo_sessions))
     SELECT mine.*,
       (SELECT COUNT(*) FROM issuer_members m WHERE m.gate_id = mine.gate_id AND ${waits('mine.leaves')}) AS waiting,
       (SELECT COUNT(*) FROM issuer_members m WHERE m.gate_id = mine.gate_id AND m.revoked_epoch IS NULL AND m.placeholder = 0) AS members,
       (SELECT COUNT(*) FROM issuer_members m WHERE m.gate_id = mine.gate_id AND m.revoked_epoch IS NOT NULL) AS revoked_members,
       (SELECT MAX(epoch) FROM epochs e WHERE e.gate_id = mine.gate_id AND e.anchored_at IS NOT NULL) AS anchored_epoch
     FROM mine ORDER BY created_at`
  )
    .bind(actor.id)
    .all<{ gate_id: Hex; name: string; title: string; created_at: number; organiser_id: string | null; waiting: number; members: number; revoked_members: number; anchored_epoch: number | null }>();
  const gates = rows.results.map((g) => ({
    gate_id: g.gate_id,
    name: shownName(g.name),
    title: g.title,
    created_at: g.created_at,
    waiting: g.waiting,
    ...(actor.role === 'helper' ? {} : { active_members: g.members - g.waiting, revoked_members: g.revoked_members, anchored_epoch: g.anchored_epoch }),
    ...(actor.role === 'owner' ? { organiser_id: g.organiser_id } : {})
  }));
  if (actor.role !== 'owner') return ok(c, { gates });
  const demo = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM demo_sessions').first<{ n: number }>();
  return ok(c, { gates, demoSessions: demo?.n ?? 0 });
});

/**
 * One gate in full. Counts and chain state only: nothing here links a member to any use of the
 * gate, because the service never records such a link.
 */
issuer.get('/gates/:gateId', async (c) => {
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
  const gate = (await c.env.DB.prepare('SELECT name, policy, policy_hash, issuer, created_at FROM gates WHERE gate_id = ?1')
    .bind(gateId)
    .first<{ name: string; policy: string; policy_hash: string; issuer: string; created_at: number }>())!;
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

  const members = (await c.env.DB.prepare(
    `SELECT COUNT(*) AS total, COUNT(CASE WHEN ${waits('?2')} THEN 1 END) AS waiting, COUNT(m.revoked_epoch) AS revoked, COALESCE(SUM(m.placeholder), 0) AS placeholders
     FROM issuer_members m WHERE m.gate_id = ?1`
  )
    .bind(gateId, await leavesPublished(c.env, gateId))
    .first<{ total: number; waiting: number; revoked: number; placeholders: number }>())!;
  const pending = await c.env.DB.prepare(`SELECT 1 AS one FROM operations WHERE gate_id = ?1 AND kind IN ('create_gate','advance_root') AND status IN ('queued','submitted','reconciling')`).bind(gateId).first();
  const invites = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM issuer_invites WHERE gate_id = ?1 AND used_at IS NULL AND expires_at > ?2').bind(gateId, now()).first<{ n: number }>();
  const epochs = await c.env.DB.prepare('SELECT epoch, root, snapshot_hash, member_count, anchored_at, tx_hash FROM epochs WHERE gate_id = ?1 ORDER BY epoch DESC LIMIT 50').bind(gateId).all();
  const resources = await c.env.DB.prepare('SELECT resource_id, sha256 FROM resources WHERE gate_id = ?1').bind(gateId).all<{ resource_id: string; sha256: string }>();
  const operations = await c.env.DB.prepare('SELECT id, kind, gate_id, status, reason, tx_hash, spent_wei, attempts, created_at, updated_at FROM operations WHERE gate_id = ?1 ORDER BY seq DESC LIMIT 50').bind(gateId).all();
  const spent = await c.env.DB.prepare('SELECT spent_wei FROM operations WHERE gate_id = ?1 AND spent_wei IS NOT NULL').bind(gateId).all<{ spent_wei: string }>();

  return ok(c, {
    gateId,
    name: shownName(gate.name),
    createdAt: gate.created_at,
    issuer: gate.issuer,
    policy,
    policyHash: gate.policy_hash,
    chain: chain && { epoch: chain.epoch, root: chain.root.toString(), paused: chain.paused },
    members: { active: members.total - members.placeholders - members.revoked - members.waiting, waiting: members.waiting, revoked: members.revoked, limit: MAX_MEMBERS, pendingInvites: invites?.n ?? 0 },
    // True when the chain does not enforce what was last published and nothing is on its way.
    unpublished: chain !== null && !pending && (await expectedRoot(c.env, gateId, chain.epoch)) !== chain.root,
    pending: Boolean(pending),
    actions,
    resources: policy.resources.map((r) => ({ ...r, sha256: resources.results.find((row) => row.resource_id === `${gateId}:${r.id}`)?.sha256 ?? null })),
    epochs: epochs.results,
    operations: operations.results,
    gasSpentWei: spent.results.reduce((total, r) => total + BigInt(r.spent_wei), 0n).toString()
  });
});

const leavesPublished = async (env: App['Bindings'], gateId: string): Promise<number> =>
  (await env.DB.prepare(`SELECT ${publishedLeaves('?1')} AS n`).bind(gateId).first<{ n: number }>())!.n;

/**
 * The member list for the people who run the group. Each row has the public id of the invitation
 * that was used, so an organiser can keep names in their own browser. End dates appear here and
 * nowhere a member or anybody else can read.
 */
issuer.get('/gates/:gateId/members', async (c) => {
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
  const rows = await c.env.DB.prepare(
    `SELECT m.position, m.commitment, m.invite_id, m.by_wallet, m.expires_at, m.revoked_epoch, m.placeholder, ${waits('?2')} AS waiting FROM issuer_members m WHERE m.gate_id = ?1 ORDER BY m.position`
  )
    .bind(gateId, await leavesPublished(c.env, gateId))
    .all<{ position: number; commitment: string; invite_id: string | null; by_wallet: number; expires_at: number | null; revoked_epoch: number | null; placeholder: number; waiting: number }>();
  const invitations = await c.env.DB.prepare('SELECT invite_id, expires_at, member_days FROM issuer_invites WHERE gate_id = ?1 AND used_at IS NULL AND expires_at > ?2 AND invite_id IS NOT NULL ORDER BY expires_at LIMIT 1000')
    .bind(gateId, now())
    .all<{ invite_id: string; expires_at: number; member_days: number | null }>();
  const pending = await c.env.DB.prepare(`SELECT 1 AS one FROM operations WHERE gate_id = ?1 AND kind IN ('create_gate','advance_root') AND status IN ('queued','submitted','reconciling')`).bind(gateId).first();
  return ok(c, {
    pending: Boolean(pending),
    members: rows.results.filter((m) => !m.placeholder).map((m) => ({
      commitment: m.commitment,
      inviteId: m.invite_id,
      byWallet: m.by_wallet === 1,
      memberUntil: m.expires_at,
      // An end date is kept only by those whose membership ran out.
      state: m.waiting ? 'waiting' : m.revoked_epoch === null ? 'member' : m.expires_at === null ? 'removed' : 'expired'
    })),
    invitations: invitations.results.map((i) => ({ inviteId: i.invite_id, expiresAt: i.expires_at, memberDays: i.member_days }))
  });
});

/** Sets when memberships end, or that they do not. A card already removed waits to be let back in. */
issuer.post('/gates/:gateId/renewals', async (c) => {
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
  const input = await body(c, renewalRequest);
  return ok(c, { renewed: await renewMembers(c.env, gateId, c.get('actor').id, input.commitments, input.memberDays) });
});

/** Replaces a protected document. The policy, and so the chain, is unchanged. */
issuer.post('/gates/:gateId/resources/:resourceId', async (c) => {
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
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
  await audit(c.env, c.get('actor').id, 'resource.update', gateId, c.req.param('resourceId'));
  return ok(c, { sha256 });
});

issuer.get('/roots/:gateId', async (c) => {
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
  const rows = await c.env.DB.prepare('SELECT epoch, root, snapshot_hash, member_count, anchored_at, tx_hash FROM epochs WHERE gate_id = ?1 ORDER BY epoch').bind(gateId).all();
  return ok(c, { epochs: rows.results });
});

issuer.get('/operations', async (c) => {
  const actor = only(c, 'owner', 'organiser');
  const rows = await c.env.DB.prepare(
    `SELECT id, kind, gate_id, status, reason, tx_hash, spent_wei, attempts, created_at, updated_at FROM operations o
     WHERE ?1 = 'owner' OR o.gate_id IN (SELECT g.gate_id FROM gates g WHERE g.organiser_id = ?1) ORDER BY seq DESC LIMIT 50`
  )
    .bind(actor.id)
    .all();
  return ok(c, { operations: rows.results });
});

/** Who did what, newest first. An organiser sees their own groups and helpers. */
issuer.get('/activity', async (c) => {
  const actor = only(c, 'owner', 'organiser');
  const rows = await c.env.DB.prepare(
    `SELECT a.at, a.actor, s.label, a.action, a.gate_id, a.detail FROM audit_log a LEFT JOIN staff s ON s.staff_id = a.actor
     WHERE COALESCE(a.actor, '') <> 'visitor' AND (?1 = 'owner' OR a.actor = ?1 OR s.organiser_id = ?1 OR a.gate_id IN (SELECT g.gate_id FROM gates g WHERE g.organiser_id = ?1))
     ORDER BY a.id DESC LIMIT 100`
  )
    .bind(actor.id)
    .all();
  return ok(c, { activity: rows.results });
});

/** What pays for the chain: relayer balances, the shared gas budget and the relays. */
issuer.get('/relayers', async (c) => {
  only(c, 'owner');
  return ok(c, await relayerFunds(c.env, rpc(c.env)));
});

issuer.post('/invites', async (c) => {
  const input = await body(c, inviteRequest);
  const gateId = await gateFor(c, input.gateId, 'invite');
  const expiresAt = now() + (input.validDays ?? 1) * 86_400;
  const made = await Promise.all(
    Array.from({ length: input.count }, async () => {
      const code = randomToken();
      return { code, inviteId: randomHex(16).slice(2), hash: await sha256Hex(code) };
    })
  );
  // No more unused invitations than there can be members, so nobody can fill the table with them.
  const open = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM issuer_invites WHERE gate_id = ?1 AND used_at IS NULL').bind(gateId).first<{ n: number }>();
  if ((open?.n ?? 0) + made.length > MAX_MEMBERS) throw new ApiError('GATE_FULL');
  await c.env.DB.batch([
    ...made.map((i) =>
      c.env.DB.prepare('INSERT INTO issuer_invites (invite_hash, gate_id, expires_at, invite_id, member_days) VALUES (?1, ?2, ?3, ?4, ?5)').bind(i.hash, gateId, expiresAt, i.inviteId, input.memberDays ?? null)
    ),
    auditEntry(c.env, c.get('actor').id, 'invite.create', gateId, `${input.count}`)
  ]);
  return ok(c, { invites: made.map((i) => i.code), inviteIds: made.map((i) => i.inviteId), expiresAt }, 201);
});

/**
 * Single-use passes into the demo capacity reserved for reviewers. Each is shown once, here; only
 * its hash is stored. It admits one practice session and nothing else.
 */
issuer.post('/demo-passes', async (c) => {
  const actor = only(c, 'owner');
  const input = await body(c, z.strictObject({ count: z.number().int().min(1).max(50), ttlHours: z.number().int().min(1).max(720) }));
  const expiresAt = now() + input.ttlHours * 3600;
  const passes = Array.from({ length: input.count }, () => randomToken());
  const hashes = await Promise.all(passes.map((p) => sha256Hex(p)));
  await c.env.DB.batch(hashes.map((hash) => c.env.DB.prepare('INSERT INTO demo_passes (pass_hash, expires_at) VALUES (?1, ?2)').bind(hash, expiresAt)));
  await audit(c.env, actor.id, 'demo.passes', '', `${input.count}`);
  return ok(c, { passes, expiresAt }, 201);
});

/** Lets in everybody who waits, in one new group. */
issuer.post('/publish', async (c) => {
  const input = await body(c, z.strictObject({ gateId: bytes32 }));
  const gateId = await gateFor(c, input.gateId, 'manage');
  const actor = c.get('actor');
  return ok(c, await publishNextEpoch(c.env, gateId, 'gate.publish', { actor: actor.id, limits: actor.limits, admit: true }), 202);
});

/**
 * All or nothing: members are marked revoked only together with the root that removes them. People
 * who wait stay waiting. Removing only those costs no transaction, and `operationId` is null.
 */
issuer.post('/revocations', async (c) => {
  const input = await body(c, z.strictObject({ gateId: bytes32, commitments: z.array(decimal).min(1).max(100) }));
  const gateId = await gateFor(c, input.gateId, 'manage');
  const actor = c.get('actor');
  return ok(c, await publishNextEpoch(c.env, gateId, 'member.revoke', { actor: actor.id, limits: actor.limits, revoke: input.commitments }), 202);
});

issuer.post('/pause', async (c) => {
  const input = await body(c, z.strictObject({ gateId: bytes32, paused: z.boolean() }));
  const gateId = await gateFor(c, input.gateId, 'manage');
  const actor = c.get('actor');
  const operation = newOperation(c.env, { kind: 'set_paused', gateId, payload: { paused: input.paused } }, withinDailyLimit(actor.id, actor.limits, 10));
  const [queued] = await c.env.DB.batch([
    operation.statement,
    c.env.DB.prepare(`INSERT INTO audit_log (at, actor, action, gate_id, detail) SELECT ?2, ?3, ?4, ?5, '' WHERE EXISTS (SELECT 1 FROM operations WHERE id = ?1)`)
      .bind(operation.id, now(), actor.id, input.paused ? 'gate.pause' : 'gate.resume', gateId)
  ]);
  if (queued!.meta.changes !== 1) throw new ApiError('LIMIT_REACHED');
  await wake(c.env);
  return ok(c, { operationId: operation.id }, 202);
});
