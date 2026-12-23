/**
 * Who may do what on the issuer routes.
 *
 * The owner holds the token whose SHA-256 is ADMIN_AUTH_SECRET. Organisers and helpers hold random
 * keys, stored as hashes in `staff`. Every request reads that row again, so a suspension counts from
 * the next request. A group somebody may not see does not exist for them: they get NOT_FOUND, the
 * same as for one that was never made.
 *
 * Invariant: a route that names a group calls `gateFor`; any other route calls `only`. The
 * integration tests walk through every registered route with every role and fail for one they do
 * not know.
 */
import type { Context } from 'hono';
import { bytes32, type Limits } from '@saesame/types';
import type { Hex } from 'viem';
import { ApiError, sameDigest, sha256Hex, type Env } from './env.ts';
import { bearer, rateLimit, type App } from './http.ts';

export type Role = 'owner' | 'organiser' | 'helper';

export interface Actor {
  /** 'owner' or the id of a staff row. This is what the activity log records. */
  id: string;
  role: Role;
  label: string;
  /** Whose groups these are: null is the owner of the service. */
  organiserId: string | null;
  /** Organisers only. */
  limits?: Limits;
}

/** Requests per minute for one key other than the owner's. */
const STAFF_PER_MINUTE = 180;

export async function identify(env: Env, token: string): Promise<Actor> {
  if (!env.ADMIN_AUTH_SECRET) throw new ApiError('NOT_CONFIGURED');
  const hash = await sha256Hex(token);
  if (sameDigest(hash, env.ADMIN_AUTH_SECRET.trim().toLowerCase())) return { id: 'owner', role: 'owner', label: 'Owner', organiserId: null };
  const row = await env.DB.prepare(
    `SELECT s.staff_id, s.role, s.label, s.organiser_id, s.max_groups, s.max_publications, s.max_claims,
       COALESCE(s.suspended_at, o.suspended_at) AS suspended_at
     FROM staff s LEFT JOIN staff o ON o.staff_id = s.organiser_id WHERE s.key_hash = ?1`
  )
    .bind(hash)
    .first<{ staff_id: string; role: 'organiser' | 'helper'; label: string; organiser_id: string | null; max_groups: number; max_publications: number; max_claims: number; suspended_at: number | null }>();
  if (!row) throw new ApiError('UNAUTHORIZED');
  // A suspended organiser's helpers stop with them.
  if (row.suspended_at !== null) throw new ApiError('SUSPENDED');
  await rateLimit(env, `staff:${row.staff_id}`, STAFF_PER_MINUTE);
  if (row.role === 'helper') return { id: row.staff_id, role: 'helper', label: row.label, organiserId: row.organiser_id };
  return {
    id: row.staff_id,
    role: 'organiser',
    label: row.label,
    organiserId: row.staff_id,
    limits: { groups: row.max_groups, publicationsPerDay: row.max_publications, claims: row.max_claims }
  };
}

export const identifyCaller = async (c: Context<App>, next: () => Promise<void>) => {
  c.set('actor', await identify(c.env, bearer(c)));
  await next();
};

/** For routes that name no group. */
export function only(c: Context<App>, ...roles: Role[]): Actor {
  const actor = c.get('actor');
  if (!roles.includes(actor.role)) throw new ApiError('FORBIDDEN');
  return actor;
}

/** Selects the groups an actor may see, for a query in which the gates table is called `g`. ?1 is the actor. */
export function visibleGates(actor: Actor): string {
  if (actor.role === 'owner') return `?1 = 'owner'`;
  if (actor.role === 'organiser') return 'g.organiser_id = ?1';
  // The second half holds even if an assignment outlives the group's move to another organiser.
  return 'g.gate_id IN (SELECT h.gate_id FROM helper_gates h WHERE h.staff_id = ?1) AND g.organiser_id IS (SELECT s.organiser_id FROM staff s WHERE s.staff_id = ?1)';
}

/** The group, if this caller may do this with it. Helpers may only `invite`. */
export async function gateFor(c: Context<App>, value: string | undefined, right: 'invite' | 'manage'): Promise<Hex> {
  const id = bytes32.safeParse(value);
  if (!id.success) throw new ApiError('INVALID_REQUEST');
  const actor = c.get('actor');
  const row = await c.env.DB.prepare(`SELECT 1 AS one FROM gates g WHERE g.gate_id = ?2 AND ${visibleGates(actor)}`).bind(actor.id, id.data).first();
  if (!row) throw new ApiError('NOT_FOUND');
  if (right === 'manage' && actor.role === 'helper') throw new ApiError('FORBIDDEN');
  return id.data as Hex;
}
