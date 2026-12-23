/**
 * Web sites that may use a group: the service's own, and those the owner approved for an organiser.
 *
 * Invariants:
 * - An organiser can ask. Only the owner can approve, refuse or take back.
 * - An approval counts for the groups of the organiser who asked, and for nobody else's.
 * - It is read again for every challenge, proof, grant use and claim, so taking it back counts at once.
 * - A group's rules on the chain have to name the site as well. An approval alone opens nothing.
 */
import { Hono } from 'hono';
import { decideWebsiteRequest, websiteRequest, type Policy, type Website } from '@saesame/types';
import { only, type Actor } from './access.ts';
import { ApiError, now, randomHex, type Env } from './env.ts';
import { audit } from './gates.ts';
import { body, ok, type App } from './http.ts';

const PER_ORGANISER = 10;
const ownerOf = (actor: Actor): string => actor.organiserId ?? 'owner';

export const allowedOrigins = (env: Env): string[] => (env.APP_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** The sites groups of this organiser may name; null is the owner of the service. */
export async function sitesOf(env: Env, organiserId: string | null): Promise<string[]> {
  const rows = await env.DB.prepare(`SELECT origin FROM websites WHERE owner_id = ?1 AND state = 'approved' ORDER BY origin`).bind(organiserId ?? 'owner').all<{ origin: string }>();
  return [...new Set([...allowedOrigins(env), ...rows.results.map((r) => r.origin)])];
}

/** Whether this site may act for the group now, apart from what the group's own rules say. */
export async function siteAllowed(env: Env, gateId: string, origin: string): Promise<boolean> {
  if (allowedOrigins(env).includes(origin)) return true;
  const row = await env.DB.prepare(
    `SELECT 1 AS one FROM gates g JOIN websites w ON w.owner_id = COALESCE(g.organiser_id, 'owner') WHERE g.gate_id = ?1 AND w.origin = ?2 AND w.state = 'approved'`
  )
    .bind(gateId, origin)
    .first();
  return row !== null;
}

/** The application must be allowed for this group and named in its policy. */
export async function assertAudience(env: Env, gateId: string, policy: Policy, audience: string): Promise<void> {
  if (!policy.audiences.includes(audience) || !(await siteAllowed(env, gateId, audience))) throw new ApiError('FORBIDDEN');
}

export const websiteAdmin = new Hono<App>();

websiteAdmin.get('/websites', async (c) => {
  const actor = only(c, 'owner', 'organiser');
  const rows = await c.env.DB.prepare(
    `SELECT w.site_id, w.origin, w.state, w.requested_at, w.owner_id, s.label FROM websites w LEFT JOIN staff s ON s.staff_id = w.owner_id
     WHERE ?1 = 'owner' OR w.owner_id = ?1 ORDER BY w.state = 'waiting' DESC, w.requested_at DESC LIMIT 500`
  )
    .bind(ownerOf(actor))
    .all<{ site_id: string; origin: string; state: Website['state']; requested_at: number; owner_id: string; label: string | null }>();
  return ok(c, {
    always: allowedOrigins(c.env),
    websites: rows.results.map((r) => ({
      id: r.site_id, origin: r.origin, state: r.state, requestedAt: r.requested_at,
      organiser: r.owner_id === 'owner' ? null : { id: r.owner_id, label: r.label ?? r.owner_id }
    }) satisfies Website)
  });
});

/** Asks for a site. The owner's own request is its own approval. */
websiteAdmin.post('/websites', async (c) => {
  const actor = only(c, 'owner', 'organiser');
  const { origin } = await body(c, websiteRequest);
  if (allowedOrigins(c.env).includes(origin)) throw new ApiError('INVALID_REQUEST');
  const state = actor.role === 'owner' ? 'approved' : 'waiting';
  const id = randomHex(8).slice(2);
  // The same address again changes nothing: a refusal stays one until the owner says otherwise.
  const added = await c.env.DB.prepare(
    `INSERT INTO websites (site_id, owner_id, origin, state, requested_at) SELECT ?1, ?2, ?3, ?4, ?5
     WHERE (SELECT COUNT(*) FROM websites WHERE owner_id = ?2) < ?6 ON CONFLICT (owner_id, origin) DO NOTHING`
  )
    .bind(id, ownerOf(actor), origin, state, now(), PER_ORGANISER)
    .run();
  const row = await c.env.DB.prepare('SELECT site_id, state FROM websites WHERE owner_id = ?1 AND origin = ?2').bind(ownerOf(actor), origin).first<{ site_id: string; state: Website['state'] }>();
  if (!row) throw new ApiError('LIMIT_REACHED');
  if (added.meta.changes === 1) await audit(c.env, actor.id, 'website.request', '', origin);
  return ok(c, { id: row.site_id, state: row.state }, 201);
});

/** Approves, refuses or takes back. */
websiteAdmin.post('/websites/:id', async (c) => {
  const owner = only(c, 'owner');
  const { state } = await body(c, decideWebsiteRequest);
  const row = await c.env.DB.prepare('UPDATE websites SET state = ?2, decided_at = ?3 WHERE site_id = ?1 RETURNING origin').bind(c.req.param('id'), state, now()).first<{ origin: string }>();
  if (!row) throw new ApiError('NOT_FOUND');
  await audit(c.env, owner.id, `website.${state}`, '', row.origin);
  return ok(c, { id: c.req.param('id'), state });
});

/** For a group that has just moved to another organiser: the sites it uses stay approved, for its new one. */
export const carrySites = (env: Env, gateId: string, from: string | null, to: string | null) =>
  env.DB.prepare(
    `INSERT INTO websites (site_id, owner_id, origin, state, requested_at, decided_at)
     SELECT lower(hex(randomblob(8))), ?3, w.origin, 'approved', ?4, ?4 FROM gates g JOIN websites w ON w.owner_id = ?2 AND w.state = 'approved'
     WHERE g.gate_id = ?1 AND COALESCE(g.organiser_id, 'owner') = ?3 AND w.origin IN (SELECT value FROM json_each(g.policy, '$.audiences'))
     ON CONFLICT (owner_id, origin) DO UPDATE SET state = 'approved', decided_at = excluded.decided_at`
  ).bind(gateId, from ?? 'owner', to ?? 'owner', now());
