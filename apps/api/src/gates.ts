/**
 * Gate creation, membership and epoch publication, shared by the issuer routes, the scheduled jobs
 * and the demo sessions. Callers are responsible for authorisation; nothing here is reachable
 * without one of them.
 *
 * A member row is in one of three states. In the group: its leaf is in the last group published.
 * Waiting: it joined after that, or was removed and let back in, and enters with the next
 * publication an organiser asks for. Removed: its leaf is zero. Only an organiser's own publication
 * admits people who wait; removing somebody, or a membership running out, never does.
 */
import { Group } from '@semaphore-protocol/group';
import {
  actionIdFor, documentHash, encodePolicy, encodeSnapshot, gateIdFor, gateSaltFor, MAX_MEMBERS, placeholderCommitment, policySchema, type Limits, type Policy
} from '@saesame/types';
import type { Hex } from 'viem';
import { contractsOf, finalizedGate, rpc } from './chain.ts';
import { ApiError, now, sha256Hex, type Env } from './env.ts';
import { issuerAddress, newOperation, wake } from './relayer.ts';

export const allowedOrigins = (env: Env): string[] => (env.APP_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** A gate and its policy, or NOT_FOUND. */
export async function gateRecord(env: Env, gateId: string) {
  const row = await env.DB.prepare('SELECT policy, policy_hash, issuer FROM gates WHERE gate_id = ?1').bind(gateId).first<{ policy: string; policy_hash: string; issuer: string }>();
  if (!row) throw new ApiError('NOT_FOUND');
  return { ...row, parsed: policySchema.parse(JSON.parse(row.policy)) as Policy };
}

/** The application must be known to the service and named in the gate's policy. */
export function assertAudience(env: Env, policy: Policy, audience: string): void {
  if (!allowedOrigins(env).includes(audience) || !policy.audiences.includes(audience)) throw new ApiError('FORBIDDEN');
}

/** `actor` is 'owner', the id of an organiser or helper, 'service' for a job or 'visitor' for a demo session. */
export const auditEntry = (env: Env, actor: string, action: string, gateId: string, detail: string) =>
  env.DB.prepare('INSERT INTO audit_log (at, actor, action, gate_id, detail) VALUES (?1, ?2, ?3, ?4, ?5)').bind(now(), actor, action, gateId, detail);
export const audit = (env: Env, actor: string, action: string, gateId: string, detail: string) => auditEntry(env, actor, action, gateId, detail).run();

const DAY = 86_400;
/** Midnight UTC after the last day, so that memberships ending on one day leave in one change. */
export const membershipEnd = (days: number): number => (Math.floor(now() / DAY) + days + 1) * DAY;

const OPEN = `status IN ('queued','submitted','reconciling')`;
const MEMBERSHIP_UPDATES = `kind IN ('create_gate','advance_root')`;

/** SQL for how many leaves the last group has that is on the chain or on its way there. */
export const publishedLeaves = (gateId: string): string =>
  `COALESCE((SELECT e.member_count FROM epochs e WHERE e.gate_id = ${gateId} AND (e.anchored_at IS NOT NULL
     OR EXISTS (SELECT 1 FROM operations o WHERE o.gate_id = e.gate_id AND o.${MEMBERSHIP_UPDATES} AND o.${OPEN})) ORDER BY e.epoch DESC LIMIT 1), 0)`;
/** SQL for a member `m` who waits for a publication, given how many leaves are published. */
export const waits = (published: string): string => `m.revoked_epoch IS NULL AND m.placeholder = 0 AND (m.readmit = 1 OR m.position >= ${published})`;

/** What an organiser has used of their limits. */
export async function usage(env: Env, organiserId: string): Promise<Limits> {
  const row = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM gates WHERE organiser_id = ?1) AS groups, ${PUBLISHED_TODAY('?1', '?2')} AS publications,
       (SELECT COALESCE(SUM(claim_capacity), 0) FROM gates WHERE organiser_id = ?1) AS claims`
  )
    .bind(organiserId, startOfDay())
    .first<{ groups: number; publications: number; claims: number }>();
  return { groups: row!.groups, publicationsPerDay: row!.publications, claims: row!.claims };
}
const startOfDay = () => Math.floor(now() / DAY) * DAY;
/** Counted in the activity log, which is written in the same transaction as the change itself. */
function PUBLISHED_TODAY(actor: string, since: string): string {
  return `(SELECT COUNT(*) FROM audit_log WHERE actor = ${actor} AND at >= ${since} AND action IN ('gate.publish','member.revoke','gate.pause','gate.resume'))`;
}
/** A condition for newOperation: this actor may still change the chain today. Its parameters are bound from ?`first`. */
export function withinDailyLimit(actor: string, limits: Limits | undefined, first: number): { sql: string; params: Array<string | number> } {
  if (!limits) return { sql: '1', params: [] };
  return { sql: `${PUBLISHED_TODAY(`?${first}`, `?${first + 1}`)} < ?${first + 2}`, params: [actor, startOfDay(), limits.publicationsPerDay] };
}

/** Writes the snapshot object and returns what the epoch row records about it. */
async function writeSnapshot(env: Env, gateId: Hex, epoch: number, members: bigint[], root = new Group(members).root) {
  const snapshot = encodeSnapshot({ registry: contractsOf(env).registry, gateId, epoch, members });
  const snapshotHash = documentHash(snapshot);
  // Named by its content, so writing it can never replace bytes another publication points at.
  const objectKey = `snapshots/${gateId}/${epoch}-${snapshotHash.slice(2, 18)}.json`;
  await env.CONTENT.put(objectKey, snapshot);
  return { root, snapshotHash, objectKey };
}

export interface NewGate {
  /** Fixes the gate id together with the issuer address. */
  name: string;
  title: string;
  issuerStatement: string;
  audiences: string[];
  members: bigint[];
  resources: Array<{ id: string; title: string; body: string; audiences: string[] }>;
  actions: Array<{ name: string; title: string; deadline: number; capacity: number }>;
  /** Who asked, for the activity log. */
  actor: string;
  /** The organiser it belongs to; null is the owner of the service. */
  organiserId?: string | null;
}

/**
 * Names are unique, because the gate identifier comes from them. An organiser's names have their id
 * in front, so nobody learns from a refused name what somebody else has called a group.
 */
const storedName = (organiserId: string | null | undefined, name: string): string => (organiserId ? `${organiserId}/${name}` : name);
export const shownName = (stored: string): string => stored.slice(stored.indexOf('/') + 1);

/** SQL for whether organiser ?7 has room for one more group with ?8 places. */
const HAS_ROOM = `(?7 IS NULL OR EXISTS (SELECT 1 FROM staff s WHERE s.staff_id = ?7 AND s.suspended_at IS NULL
  AND (SELECT COUNT(*) FROM gates g WHERE g.organiser_id = ?7) < s.max_groups
  AND (SELECT COALESCE(SUM(g.claim_capacity), 0) FROM gates g WHERE g.organiser_id = ?7) + ?8 <= s.max_claims))`;

/**
 * Stores a new gate and queues its creation and actions on chain. Every row is written in one
 * transaction, so of two requests for one name only one leaves anything behind. `alongside` adds
 * the caller's own rows to that transaction.
 */
export async function createGate(env: Env, input: NewGate, alongside?: (gate: { gateId: Hex; actionIds: Hex[] }) => D1PreparedStatement[]) {
  const allowed = new Set(allowedOrigins(env));
  if (!input.audiences.every((a) => allowed.has(a))) throw new ApiError('INVALID_REQUEST');
  if (!input.resources.every((r) => r.audiences.every((a) => input.audiences.includes(a)))) throw new ApiError('INVALID_REQUEST');
  const address = issuerAddress(env);
  if (!address) throw new ApiError('NOT_CONFIGURED');
  const organiserId = input.organiserId ?? null;
  const name = storedName(organiserId, input.name);
  const salt = gateSaltFor(name);
  const gateId = gateIdFor(address, salt);
  const placeholder = placeholderCommitment(gateId);
  const real = input.members;
  if (real.some((m) => m === 0n || m === placeholder) || new Set(real).size !== real.length || real.length > MAX_MEMBERS) throw new ApiError('INVALID_REQUEST');
  const members = real.length ? real : [placeholder];
  const capacity = input.actions.reduce((total, a) => total + a.capacity, 0);
  const exists = () => env.DB.prepare('SELECT 1 AS one FROM gates WHERE gate_id = ?1 OR name = ?2').bind(gateId, name).first();
  if (await exists()) throw new ApiError('INVALID_REQUEST');
  const hasRoom = async () => {
    const usedUp = organiserId && (await env.DB.prepare(`SELECT ${HAS_ROOM.replaceAll('?7', '?1').replaceAll('?8', '?2')} AS room`).bind(organiserId, capacity).first<{ room: number }>())?.room !== 1;
    if (usedUp) throw new ApiError('LIMIT_REACHED');
  };
  await hasRoom();

  const actions = input.actions.map((a) => ({ ...a, id: actionIdFor(a.name) }));
  const document: Policy = {
    v: 1,
    gateId,
    name: input.title,
    audiences: input.audiences,
    resources: input.resources.map(({ id, title, audiences }) => ({ id, title, audiences })),
    actions: actions.map(({ id, title }) => ({ id, title })),
    issuerStatement: input.issuerStatement
  };
  const policy = encodePolicy(document);
  const policyHash = documentHash(policy);

  const [first, ...resources] = await Promise.all([
    writeSnapshot(env, gateId, 1, members),
    ...input.resources.map(async (resource) => {
      const sha256 = await sha256Hex(resource.body);
      const objectKey = `content/${gateId}/${resource.id}-${sha256.slice(0, 16)}`;
      await env.CONTENT.put(objectKey, resource.body);
      return env.DB.prepare('INSERT INTO resources (resource_id, gate_id, title, object_key, sha256) VALUES (?1, ?2, ?3, ?4, ?5)')
        .bind(`${gateId}:${resource.id}`, gateId, resource.title, objectKey, sha256);
    })
  ]);
  const operations = [
    newOperation(env, { kind: 'create_gate', gateId, payload: { salt, root: first.root.toString(), snapshotHash: first.snapshotHash, policyHash } }),
    ...actions.map((action) =>
      newOperation(env, { kind: 'register_action', gateId, actionId: action.id, payload: { actionId: action.id, deadline: action.deadline, capacity: action.capacity } })
    )
  ];
  try {
    await env.DB.batch([
      // Without room the policy is null, which the table refuses, and with it everything here.
      env.DB.prepare(`INSERT INTO gates (gate_id, name, policy, policy_hash, issuer, created_at, organiser_id, claim_capacity) VALUES (?1, ?2, CASE WHEN ${HAS_ROOM} THEN ?3 END, ?4, ?5, ?6, ?7, ?8)`)
        .bind(gateId, name, policy, policyHash, address, now(), organiserId, capacity),
      ...resources,
      env.DB.prepare('INSERT INTO epochs (gate_id, epoch, root, snapshot_hash, object_key, member_count) VALUES (?1, 1, ?2, ?3, ?4, ?5)')
        .bind(gateId, first.root.toString(), first.snapshotHash, first.objectKey, members.length),
      // One statement for the whole group: a statement per member costs Worker CPU for each.
      env.DB.prepare('INSERT INTO issuer_members (gate_id, position, commitment, placeholder) SELECT ?1, key, value, ?3 FROM json_each(?2)').bind(gateId, JSON.stringify(members.map(String)), real.length ? 0 : 1),
      ...operations.map((o) => o.statement),
      auditEntry(env, input.actor, 'gate.create', gateId, `${real.length} members`),
      ...(alongside?.({ gateId, actionIds: actions.map((a) => a.id) }) ?? [])
    ]);
  } catch (error) {
    // The name was taken, or the last place used, while this request was preparing.
    if (await exists()) throw new ApiError('INVALID_REQUEST');
    await hasRoom();
    throw error;
  }
  await wake(env);
  return { gateId, policyHash, root: first.root.toString(), actionIds: actions.map((a) => a.id), operations: operations.map((o) => o.id) };
}

export interface MembershipChange {
  /** Who asked, for the activity log and the daily limit. */
  actor: string;
  limits?: Limits | undefined;
  /** Lets in everybody who waits. */
  admit?: boolean;
  /** Commitments to remove, in the same transaction that queues the new root. */
  revoke?: string[];
  /** Further rows for that transaction. Each must apply only if `queued` holds. */
  alongside?: (queued: { sql: string; operationId: string }) => D1PreparedStatement[];
}

interface MemberRow {
  position: number;
  commitment: string;
  revoked_epoch: number | null;
  expires_at: number | null;
  readmit: number;
  placeholder: number;
}

/** The leaves of a group. People who wait are left out unless they are let in now. */
function leavesOf(gateId: Hex, rows: MemberRow[], published: number, admit: boolean, leaving = new Set<number>()): bigint[] {
  const leaves = rows
    .filter((r) => admit || r.position < published)
    .map((r) => (r.revoked_epoch !== null || leaving.has(r.position) || (r.readmit === 1 && !admit) ? 0n : BigInt(r.commitment)));
  // When the only member of a group of one has left, the root would be zero, which the registry refuses.
  return leaves.length === 1 && leaves[0] === 0n ? [placeholderCommitment(gateId)] : leaves;
}

const memberRows = async (env: Env, gateId: string): Promise<MemberRow[]> =>
  (await env.DB.prepare('SELECT position, commitment, revoked_epoch, expires_at, readmit, placeholder FROM issuer_members WHERE gate_id = ?1 ORDER BY position').bind(gateId).all<MemberRow>()).results;

/** The root the chain should have, given what has been published. */
export async function expectedRoot(env: Env, gateId: Hex, epoch: number): Promise<bigint> {
  const row = await env.DB.prepare('SELECT member_count FROM epochs WHERE gate_id = ?1 AND epoch = ?2').bind(gateId, epoch).first<{ member_count: number }>();
  const rows = await memberRows(env, gateId);
  return new Group(leavesOf(gateId, rows, row?.member_count ?? rows.length, false)).root;
}

/**
 * Builds the next epoch from the current membership and queues the on-chain update. Memberships
 * that have run out leave with it, whoever asked.
 *
 * Invariant: the membership it publishes, the snapshot it stores, the removals it records and the
 * operation it queues all come from one view of the gate, or none of them is written. Reading the
 * chain and writing files take time, so the final transaction checks that no other update was
 * queued since this one looked, that nobody was let back in or turned away meanwhile, and that the
 * epoch it is about to write is not already anchored. The database enforces this across Worker
 * instances. A refused caller retries.
 */
export async function publishNextEpoch(env: Env, gateId: Hex, reason: 'gate.publish' | 'member.revoke' | 'member.expire', change: MembershipChange) {
  const latest = await env.DB.prepare(
    `SELECT g.member_version AS version, COALESCE(MAX(o.seq), 0) AS seq, COUNT(CASE WHEN o.${OPEN} THEN 1 END) AS pending
     FROM gates g LEFT JOIN operations o ON o.gate_id = g.gate_id AND o.${MEMBERSHIP_UPDATES} WHERE g.gate_id = ?1`
  )
    .bind(gateId)
    .first<{ version: number | null; seq: number; pending: number }>();
  if ((latest?.pending ?? 0) > 0) throw new ApiError('UPDATE_IN_PROGRESS');
  const version = latest?.version ?? 0;

  const state = await finalizedGate(env, rpc(env), gateId);
  const rows = await memberRows(env, gateId);
  const published = (await env.DB.prepare('SELECT member_count FROM epochs WHERE gate_id = ?1 AND epoch = ?2').bind(gateId, state.epoch).first<{ member_count: number }>())?.member_count ?? rows.length;
  const at = now();
  const named = new Set(change.revoke ?? []);
  const current = rows.filter((r) => r.revoked_epoch === null && r.placeholder === 0);
  const removed = current.filter((r) => named.has(r.commitment));
  if (change.revoke && !removed.length) throw new ApiError('NOT_FOUND');
  const expired = current.filter((r) => r.expires_at !== null && r.expires_at <= at && !named.has(r.commitment));
  const leaving = new Set([...removed, ...expired].map((r) => r.position));
  const members = leavesOf(gateId, rows, published, change.admit ?? false, leaving);
  const epoch = state.epoch + 1;
  const root = new Group(members).root;
  if (root === state.root) {
    // Everybody who leaves was still waiting: the chain never had them, so nothing is sent to it.
    if (!leaving.size) throw new ApiError('INVALID_REQUEST');
    await turnAway(env, gateId, change.actor, [...leaving], version);
    return { epoch: state.epoch, root: root.toString(), operationId: null };
  }
  const next = await writeSnapshot(env, gateId, epoch, members, root);

  const limit = withinDailyLimit(change.actor, change.limits, 13);
  const operation = newOperation(
    env,
    { kind: 'advance_root', gateId, payload: { expectedEpoch: state.epoch, nextRoot: next.root.toString(), nextSnapshotHash: next.snapshotHash } },
    {
      sql: `(SELECT COALESCE(MAX(seq), 0) FROM operations WHERE gate_id = ?3 AND ${MEMBERSHIP_UPDATES}) = ?10
            AND NOT EXISTS (SELECT 1 FROM epochs WHERE gate_id = ?3 AND epoch = ?11 AND anchored_at IS NOT NULL)
            AND (SELECT member_version FROM gates WHERE gate_id = ?3) = ?12
            AND ${limit.sql}`,
      params: [latest?.seq ?? 0, epoch, version, ...limit.params]
    }
  );
  // Everything else is written only if the operation was.
  const queued = { sql: 'EXISTS (SELECT 1 FROM operations WHERE id = ?1)', operationId: operation.id };
  const leave = (positions: number[], forGood: boolean) =>
    env.DB.prepare(
      `UPDATE issuer_members SET revoked_epoch = ?3, readmit = 0${forGood ? ', expires_at = NULL' : ''}
       WHERE gate_id = ?2 AND revoked_epoch IS NULL AND position IN (SELECT value FROM json_each(?4)) AND ${queued.sql}`
    ).bind(operation.id, gateId, epoch, JSON.stringify(positions));
  const [inserted] = await env.DB.batch([
    operation.statement,
    env.DB.prepare(
      `INSERT INTO epochs (gate_id, epoch, root, snapshot_hash, object_key, member_count) SELECT ?2, ?3, ?4, ?5, ?6, ?7 WHERE ${queued.sql}
       ON CONFLICT (gate_id, epoch) DO UPDATE SET root = ?4, snapshot_hash = ?5, object_key = ?6, member_count = ?7, tx_hash = NULL`
    ).bind(operation.id, gateId, epoch, next.root.toString(), next.snapshotHash, next.objectKey, members.length),
    leave(removed.map((r) => r.position), true),
    leave(expired.map((r) => r.position), false),
    ...(change.admit ? [env.DB.prepare(`UPDATE issuer_members SET readmit = 0 WHERE gate_id = ?2 AND readmit = 1 AND ${queued.sql}`).bind(operation.id, gateId)] : []),
    env.DB.prepare(`INSERT INTO audit_log (at, actor, action, gate_id, detail) SELECT ?2, ?3, ?4, ?5, ?6 WHERE ${queued.sql}`)
      .bind(operation.id, now(), change.actor, reason, gateId, `epoch ${epoch}${removed.length ? `, ${removed.length} removed` : ''}${expired.length ? `, ${expired.length} expired` : ''}`),
    ...(change.alongside?.(queued) ?? [])
  ]);
  if (inserted!.meta.changes !== 1) {
    if (change.limits && (await usage(env, change.actor)).publicationsPerDay >= change.limits.publicationsPerDay) throw new ApiError('LIMIT_REACHED');
    throw new ApiError('UPDATE_IN_PROGRESS');
  }
  await wake(env);
  return { epoch, root: next.root.toString(), operationId: operation.id };
}

/** Marks people as removed who were never in a published group, unless one was queued meanwhile. */
async function turnAway(env: Env, gateId: string, actor: string, positions: number[], version: number): Promise<void> {
  const [changed] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE issuer_members AS m SET revoked_epoch = 0, readmit = 0, expires_at = CASE WHEN expires_at <= ?4 THEN expires_at END
       WHERE m.gate_id = ?1 AND m.position IN (SELECT value FROM json_each(?2)) AND ${waits(publishedLeaves('?1'))}
         AND (SELECT member_version FROM gates WHERE gate_id = ?1) = ?3`
    ).bind(gateId, JSON.stringify(positions), version, now()),
    env.DB.prepare('UPDATE gates SET member_version = member_version + 1 WHERE gate_id = ?1').bind(gateId),
    env.DB.prepare(
      `INSERT INTO audit_log (at, actor, action, gate_id, detail) SELECT ?1, ?2, 'member.decline', ?3, ?4
       WHERE EXISTS (SELECT 1 FROM issuer_members WHERE gate_id = ?3 AND position = ?5 AND revoked_epoch = 0)`
    ).bind(now(), actor, gateId, `${positions.length}`, positions[0])
  ]);
  if (changed!.meta.changes !== positions.length) throw new ApiError('UPDATE_IN_PROGRESS');
}

/** New end dates. Somebody already removed is let back in, and waits for the next publication. */
export async function renewMembers(env: Env, gateId: Hex, actor: string, commitments: string[], memberDays: number | null): Promise<number> {
  const [changed] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE issuer_members SET expires_at = ?3, readmit = CASE WHEN revoked_epoch IS NULL THEN readmit ELSE 1 END, revoked_epoch = NULL
       WHERE gate_id = ?1 AND placeholder = 0 AND commitment IN (SELECT value FROM json_each(?2))`
    ).bind(gateId, JSON.stringify(commitments), memberDays === null ? null : membershipEnd(memberDays)),
    env.DB.prepare('UPDATE gates SET member_version = member_version + 1 WHERE gate_id = ?1').bind(gateId),
    auditEntry(env, actor, 'member.renew', gateId, `${commitments.length}`)
  ]);
  if (changed!.meta.changes === 0) throw new ApiError('NOT_FOUND');
  return changed!.meta.changes;
}

/** Groups looked at in one run. Each costs one transaction, whatever the number of people. */
const GATES_PER_EXPIRY = 3;

/**
 * Removes memberships that have run out, a whole group at a time, and tries again where an earlier
 * removal never reached the chain. Chosen at random among those that need it, so a group that keeps
 * failing cannot hold up the others.
 */
export async function removeExpired(env: Env): Promise<{ published: number; waiting: number }> {
  const due = await env.DB.prepare(
    `SELECT g.gate_id FROM gates g
     WHERE NOT EXISTS (SELECT 1 FROM operations o WHERE o.gate_id = g.gate_id AND o.${MEMBERSHIP_UPDATES} AND o.${OPEN})
       AND g.gate_id IN (
         SELECT gate_id FROM issuer_members WHERE expires_at <= ?1 AND revoked_epoch IS NULL
         UNION
         SELECT m.gate_id FROM issuer_members m WHERE m.revoked_epoch > 1
           AND m.revoked_epoch > (SELECT MAX(e.epoch) FROM epochs e WHERE e.gate_id = m.gate_id AND e.anchored_at IS NOT NULL))
     ORDER BY RANDOM()`
  )
    .bind(now())
    .all<{ gate_id: Hex }>();
  let published = 0;
  for (const { gate_id: gateId } of due.results.slice(0, GATES_PER_EXPIRY)) {
    try {
      await publishNextEpoch(env, gateId, 'member.expire', { actor: 'service' });
      published += 1;
    } catch (error) {
      // The next run tries again. A failure of one group must not keep the rest waiting.
      console.warn(JSON.stringify({ event: 'expiry_failed', error: error instanceof ApiError ? error.code : 'INTERNAL' }));
    }
  }
  return { published, waiting: due.results.length - published };
}
