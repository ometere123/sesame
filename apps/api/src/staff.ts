/**
 * Organisers and helpers: who else may run groups here.
 *
 * Threats considered: a key that leaks (only its hash is stored, it is shown once, and it can be
 * replaced or suspended at once), an organiser reaching for another's groups or helpers (every
 * statement here names the caller), and an organiser using up what the service pays for (limits).
 */
import { Hono } from 'hono';
import { changeHelperRequest, changeOrganiserRequest, createHelperRequest, createOrganiserRequest, transferRequest, type Policy } from '@saesame/types';
import type { Hex } from 'viem';
import { gateFor, only, type Actor } from './access.ts';
import { actionState, finalizedGate, rpc } from './chain.ts';
import { ApiError, now, randomHex, randomToken, sha256Hex, type Env } from './env.ts';
import { audit, auditEntry, usage } from './gates.ts';
import { body, ok, type App } from './http.ts';
import { carrySites } from './websites.ts';

export const staff = new Hono<App>();

/** A key and what is stored of it. */
async function newKey(): Promise<{ key: string; hash: string }> {
  const key = randomToken();
  return { key, hash: await sha256Hex(key) };
}

staff.get('/organisers', async (c) => {
  only(c, 'owner');
  const rows = await c.env.DB.prepare(`SELECT staff_id, label, max_groups, max_publications, max_claims, created_at, suspended_at FROM staff WHERE role = 'organiser' ORDER BY created_at`)
    .all<{ staff_id: string; label: string; max_groups: number; max_publications: number; max_claims: number; created_at: number; suspended_at: number | null }>();
  return ok(c, {
    organisers: await Promise.all(
      rows.results.map(async (r) => ({
        id: r.staff_id,
        label: r.label,
        createdAt: r.created_at,
        suspended: r.suspended_at !== null,
        limits: { groups: r.max_groups, publicationsPerDay: r.max_publications, claims: r.max_claims },
        used: await usage(c.env, r.staff_id)
      }))
    )
  });
});

staff.post('/organisers', async (c) => {
  const owner = only(c, 'owner');
  const input = await body(c, createOrganiserRequest);
  const id = `org_${randomHex(8).slice(2)}`;
  const { key, hash } = await newKey();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO staff (staff_id, role, label, key_hash, max_groups, max_publications, max_claims, created_at) VALUES (?1, 'organiser', ?2, ?3, ?4, ?5, ?6, ?7)`)
      .bind(id, input.label, hash, input.limits.groups, input.limits.publicationsPerDay, input.limits.claims, now()),
    auditEntry(c.env, owner.id, 'organiser.create', '', id)
  ]);
  return ok(c, { id, key }, 201);
});

staff.post('/organisers/:id', async (c) => {
  const owner = only(c, 'owner');
  const input = await body(c, changeOrganiserRequest);
  const id = c.req.param('id');
  const changed = await c.env.DB.prepare(
    `UPDATE staff SET label = COALESCE(?2, label), max_groups = COALESCE(?3, max_groups), max_publications = COALESCE(?4, max_publications), max_claims = COALESCE(?5, max_claims),
       suspended_at = CASE ?6 WHEN 1 THEN COALESCE(suspended_at, ?7) WHEN 0 THEN NULL ELSE suspended_at END
     WHERE staff_id = ?1 AND role = 'organiser'`
  )
    .bind(id, input.label ?? null, input.limits?.groups ?? null, input.limits?.publicationsPerDay ?? null, input.limits?.claims ?? null, flag(input.suspended), now())
    .run();
  if (changed.meta.changes !== 1) throw new ApiError('NOT_FOUND');
  await audit(c.env, owner.id, input.suspended === undefined ? 'organiser.change' : input.suspended ? 'organiser.suspend' : 'organiser.resume', '', id);
  return ok(c, { id });
});

/** Replaces a lost or leaked key. The old one stops working at once. */
staff.post('/organisers/:id/key', async (c) => {
  const owner = only(c, 'owner');
  const { key, hash } = await newKey();
  const changed = await c.env.DB.prepare(`UPDATE staff SET key_hash = ?2 WHERE staff_id = ?1 AND role = 'organiser'`).bind(c.req.param('id'), hash).run();
  if (changed.meta.changes !== 1) throw new ApiError('NOT_FOUND');
  await audit(c.env, owner.id, 'organiser.key', '', c.req.param('id'));
  return ok(c, { id: c.req.param('id'), key }, 201);
});

/** Gives a group to another organiser, or back to the owner. Its helpers lose it. */
staff.post('/gates/:gateId/owner', async (c) => {
  const owner = only(c, 'owner');
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
  const { organiserId } = await body(c, transferRequest);
  if (await c.env.DB.prepare('SELECT 1 AS one FROM demo_sessions WHERE gate_id = ?1').bind(gateId).first()) throw new ApiError('INVALID_REQUEST');
  const capacity = await capacityOf(c.env, gateId);
  if (organiserId !== null) {
    const to = await c.env.DB.prepare(`SELECT max_groups, max_claims FROM staff WHERE staff_id = ?1 AND role = 'organiser' AND suspended_at IS NULL`).bind(organiserId).first<{ max_groups: number; max_claims: number }>();
    if (!to) throw new ApiError('NOT_FOUND');
  }
  const from = await belongsTo(c.env, gateId);
  const [moved] = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE gates SET organiser_id = ?2, claim_capacity = ?3 WHERE gate_id = ?1 AND organiser_id IS NOT ?2 AND (?2 IS NULL OR EXISTS (SELECT 1 FROM staff s WHERE s.staff_id = ?2
         AND (SELECT COUNT(*) FROM gates g WHERE g.organiser_id = ?2) < s.max_groups
         AND (SELECT COALESCE(SUM(g.claim_capacity), 0) FROM gates g WHERE g.organiser_id = ?2) + ?3 <= s.max_claims))`
    ).bind(gateId, organiserId, capacity),
    c.env.DB.prepare('DELETE FROM helper_gates WHERE gate_id = ?1 AND staff_id NOT IN (SELECT s.staff_id FROM staff s WHERE s.organiser_id IS (SELECT g.organiser_id FROM gates g WHERE g.gate_id = ?1))').bind(gateId),
    carrySites(c.env, gateId, from, organiserId)
  ]);
  if (moved!.meta.changes !== 1) throw new ApiError((await belongsTo(c.env, gateId)) === organiserId ? 'INVALID_REQUEST' : 'LIMIT_REACHED');
  await audit(c.env, owner.id, 'gate.transfer', gateId, organiserId ?? 'owner');
  return ok(c, { gateId, organiserId });
});

const belongsTo = async (env: Env, gateId: string): Promise<string | null> =>
  (await env.DB.prepare('SELECT organiser_id FROM gates WHERE gate_id = ?1').bind(gateId).first<{ organiser_id: string | null }>())!.organiser_id;

/** Groups made before places were recorded are looked up on the chain. */
async function capacityOf(env: Env, gateId: Hex): Promise<number> {
  const row = (await env.DB.prepare('SELECT policy, claim_capacity FROM gates WHERE gate_id = ?1').bind(gateId).first<{ policy: string; claim_capacity: number | null }>())!;
  if (row.claim_capacity !== null) return row.claim_capacity;
  const client = rpc(env);
  const { blockNumber } = await finalizedGate(env, client, gateId);
  const actions = await Promise.all((JSON.parse(row.policy) as Policy).actions.map((a) => actionState(env, client, gateId, a.id as Hex, blockNumber)));
  return actions.reduce((total, a) => total + a.capacity, 0);
}

const flag = (value: boolean | undefined): number | null => (value === undefined ? null : value ? 1 : 0);

// Helpers work for whoever made them: an organiser, or the owner when organiser_id is null.

staff.get('/helpers', async (c) => {
  const actor = only(c, 'owner', 'organiser');
  const rows = await c.env.DB.prepare(`SELECT staff_id, label, created_at, suspended_at FROM staff WHERE role = 'helper' AND organiser_id IS ?1 ORDER BY created_at`)
    .bind(actor.organiserId)
    .all<{ staff_id: string; label: string; created_at: number; suspended_at: number | null }>();
  const gates = await c.env.DB.prepare('SELECT h.staff_id, h.gate_id FROM helper_gates h JOIN staff s ON s.staff_id = h.staff_id WHERE s.organiser_id IS ?1').bind(actor.organiserId).all<{ staff_id: string; gate_id: string }>();
  return ok(c, {
    helpers: rows.results.map((r) => ({
      id: r.staff_id,
      label: r.label,
      createdAt: r.created_at,
      suspended: r.suspended_at !== null,
      gateIds: gates.results.filter((g) => g.staff_id === r.staff_id).map((g) => g.gate_id)
    }))
  });
});

/** Statements that give a helper exactly these groups, of those that belong to the same organiser. */
const assign = (env: Env, actor: Actor, helperId: string, gateIds: string[]): D1PreparedStatement[] => [
  env.DB.prepare('DELETE FROM helper_gates WHERE staff_id = ?1').bind(helperId),
  env.DB.prepare('INSERT INTO helper_gates (staff_id, gate_id) SELECT ?1, g.gate_id FROM gates g WHERE g.organiser_id IS ?2 AND g.gate_id IN (SELECT value FROM json_each(?3))').bind(helperId, actor.organiserId, JSON.stringify(gateIds))
];

/** Refuses groups that are not the caller's as if they did not exist. */
async function assertOwn(env: Env, actor: Actor, gateIds: string[]): Promise<void> {
  const wanted = new Set(gateIds);
  const own = await env.DB.prepare('SELECT COUNT(*) AS n FROM gates g WHERE g.organiser_id IS ?1 AND g.gate_id IN (SELECT value FROM json_each(?2)) AND g.gate_id NOT IN (SELECT gate_id FROM demo_sessions)')
    .bind(actor.organiserId, JSON.stringify([...wanted]))
    .first<{ n: number }>();
  if (own?.n !== wanted.size) throw new ApiError('NOT_FOUND');
}

/** Helpers one organiser can have. */
const MAX_HELPERS = 20;

staff.post('/helpers', async (c) => {
  const actor = only(c, 'owner', 'organiser');
  const input = await body(c, createHelperRequest);
  await assertOwn(c.env, actor, input.gateIds);
  const id = `hlp_${randomHex(8).slice(2)}`;
  const { key, hash } = await newKey();
  const [made] = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO staff (staff_id, role, organiser_id, label, key_hash, created_at) SELECT ?1, 'helper', ?2, ?3, ?4, ?5
       WHERE (SELECT COUNT(*) FROM staff WHERE role = 'helper' AND organiser_id IS ?2) < ?6`
    ).bind(id, actor.organiserId, input.label, hash, now(), MAX_HELPERS),
    ...assign(c.env, actor, id, input.gateIds)
  ]);
  if (made!.meta.changes !== 1) {
    await c.env.DB.prepare('DELETE FROM helper_gates WHERE staff_id = ?1').bind(id).run();
    throw new ApiError('LIMIT_REACHED');
  }
  await audit(c.env, actor.id, 'helper.create', '', id);
  return ok(c, { id, key }, 201);
});

/** The caller's own helper, or nothing. */
async function ownHelper(env: Env, actor: Actor, id: string): Promise<void> {
  if (!(await env.DB.prepare(`SELECT 1 AS one FROM staff WHERE staff_id = ?1 AND role = 'helper' AND organiser_id IS ?2`).bind(id, actor.organiserId).first())) throw new ApiError('NOT_FOUND');
}

staff.post('/helpers/:id', async (c) => {
  const actor = only(c, 'owner', 'organiser');
  const input = await body(c, changeHelperRequest);
  const id = c.req.param('id');
  await ownHelper(c.env, actor, id);
  if (input.gateIds) await assertOwn(c.env, actor, input.gateIds);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE staff SET label = COALESCE(?2, label), suspended_at = CASE ?3 WHEN 1 THEN COALESCE(suspended_at, ?4) WHEN 0 THEN NULL ELSE suspended_at END WHERE staff_id = ?1`
    ).bind(id, input.label ?? null, flag(input.suspended), now()),
    ...(input.gateIds ? assign(c.env, actor, id, input.gateIds) : []),
    auditEntry(c.env, actor.id, input.suspended === undefined ? 'helper.change' : input.suspended ? 'helper.suspend' : 'helper.resume', '', id)
  ]);
  return ok(c, { id });
});

staff.post('/helpers/:id/key', async (c) => {
  const actor = only(c, 'owner', 'organiser');
  const id = c.req.param('id');
  await ownHelper(c.env, actor, id);
  const { key, hash } = await newKey();
  await c.env.DB.prepare('UPDATE staff SET key_hash = ?2 WHERE staff_id = ?1').bind(id, hash).run();
  await audit(c.env, actor.id, 'helper.key', '', id);
  return ok(c, { id, key }, 201);
});
