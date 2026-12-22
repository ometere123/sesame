/**
 * Gate creation and epoch publication, shared by the issuer routes and the demo sessions. Callers
 * are responsible for authorisation; nothing here is reachable without one of them.
 */
import { Group } from '@semaphore-protocol/group';
import {
  actionIdFor, documentHash, encodePolicy, encodeSnapshot, gateIdFor, gateSaltFor, MAX_MEMBERS, type Policy
} from '@saesame/types';
import type { Hex } from 'viem';
import { contractsOf, finalizedGate, rpc } from './chain.ts';
import { ApiError, now, sha256Hex, type Env } from './env.ts';
import { enqueue, issuerAddress, newOperation } from './relayer.ts';

export const allowedOrigins = (env: Env): string[] => (env.APP_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export const audit = (env: Env, action: string, gateId: string, detail: string) =>
  env.DB.prepare('INSERT INTO audit_log (at, action, gate_id, detail) VALUES (?1, ?2, ?3, ?4)').bind(now(), action, gateId, detail).run();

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
}

/**
 * Stores a new gate and queues its creation and actions on chain. Every row is written in one
 * transaction, so of two requests for one name only one leaves anything behind. `alongside` adds
 * the caller's own rows to that transaction.
 */
export async function createGate(env: Env, input: NewGate, alongside?: (gate: { gateId: Hex; actionIds: Hex[] }) => D1PreparedStatement[]) {
  const allowed = new Set(allowedOrigins(env));
  if (!input.audiences.every((a) => allowed.has(a))) throw new ApiError('INVALID_REQUEST');
  if (!input.resources.every((r) => r.audiences.every((a) => input.audiences.includes(a)))) throw new ApiError('INVALID_REQUEST');
  const { members } = input;
  if (members.some((m) => m === 0n) || new Set(members).size !== members.length || members.length > MAX_MEMBERS) throw new ApiError('INVALID_REQUEST');
  const address = issuerAddress(env);
  if (!address) throw new ApiError('NOT_CONFIGURED');
  const salt = gateSaltFor(input.name);
  const gateId = gateIdFor(address, salt);
  const exists = () => env.DB.prepare('SELECT 1 AS one FROM gates WHERE gate_id = ?1 OR name = ?2').bind(gateId, input.name).first();
  if (await exists()) throw new ApiError('INVALID_REQUEST');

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

  const resources: D1PreparedStatement[] = [];
  for (const resource of input.resources) {
    const sha256 = await sha256Hex(resource.body);
    const objectKey = `content/${gateId}/${resource.id}-${sha256.slice(0, 16)}`;
    await env.CONTENT.put(objectKey, resource.body);
    resources.push(
      env.DB.prepare('INSERT INTO resources (resource_id, gate_id, title, object_key, sha256) VALUES (?1, ?2, ?3, ?4, ?5)')
        .bind(`${gateId}:${resource.id}`, gateId, resource.title, objectKey, sha256)
    );
  }
  const first = await writeSnapshot(env, gateId, 1, members);
  const operations = [
    newOperation(env, { kind: 'create_gate', gateId, payload: { salt, root: first.root.toString(), snapshotHash: first.snapshotHash, policyHash } }),
    ...actions.map((action) =>
      newOperation(env, { kind: 'register_action', gateId, actionId: action.id, payload: { actionId: action.id, deadline: action.deadline, capacity: action.capacity } })
    )
  ];
  try {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO gates (gate_id, name, policy, policy_hash, issuer, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(gateId, input.name, policy, policyHash, address, now()),
      ...resources,
      env.DB.prepare('INSERT INTO epochs (gate_id, epoch, root, snapshot_hash, object_key, member_count) VALUES (?1, 1, ?2, ?3, ?4, ?5)')
        .bind(gateId, first.root.toString(), first.snapshotHash, first.objectKey, members.length),
      // One statement for the whole group: a statement per member costs Worker CPU for each.
      env.DB.prepare('INSERT INTO issuer_members (gate_id, position, commitment) SELECT ?1, key, value FROM json_each(?2)').bind(gateId, JSON.stringify(members.map(String))),
      ...operations.map((o) => o.statement),
      ...(alongside?.({ gateId, actionIds: actions.map((a) => a.id) }) ?? [])
    ]);
  } catch (error) {
    // The name was taken while this request was preparing.
    if (await exists()) throw new ApiError('INVALID_REQUEST');
    throw error;
  }
  for (const operation of operations) await enqueue(env, operation.id);
  await audit(env, 'gate.create', gateId, `${members.length} members`);
  return { gateId, policyHash, root: first.root.toString(), actionIds: actions.map((a) => a.id), operations: operations.map((o) => o.id) };
}

const MEMBERSHIP_UPDATES = `kind IN ('create_gate','advance_root')`;

export interface MembershipChange {
  /** Commitments to remove, in the same transaction that queues the new root. */
  revoke?: string[];
  /** Further rows for that transaction. Each must apply only if `queued` holds. */
  alongside?: (queued: { sql: string; operationId: string }) => D1PreparedStatement[];
}

/**
 * Builds the next epoch from the current membership and queues the on-chain update.
 *
 * Invariant: the membership it publishes, the snapshot it stores, the revocations it records and
 * the operation it queues all come from one view of the gate, or none of them is written. Reading
 * the chain and writing files take time, so the final transaction checks that no other update was
 * queued since this one looked, and that the epoch it is about to write is not already anchored.
 * The database enforces this across Worker instances. A refused caller retries.
 */
export async function publishNextEpoch(env: Env, gateId: Hex, reason: string, change: MembershipChange = {}) {
  const latest = await env.DB.prepare(
    `SELECT COALESCE(MAX(seq), 0) AS seq, COUNT(CASE WHEN status IN ('queued','submitted','reconciling') THEN 1 END) AS pending
     FROM operations WHERE gate_id = ?1 AND ${MEMBERSHIP_UPDATES}`
  )
    .bind(gateId)
    .first<{ seq: number; pending: number }>();
  if ((latest?.pending ?? 0) > 0) throw new ApiError('UPDATE_IN_PROGRESS');

  const state = await finalizedGate(env, rpc(env), gateId);
  const rows = await env.DB.prepare('SELECT commitment, revoked_epoch FROM issuer_members WHERE gate_id = ?1 ORDER BY position')
    .bind(gateId)
    .all<{ commitment: string; revoked_epoch: number | null }>();
  const leaving = new Set(change.revoke ?? []);
  const removed = rows.results.filter((r) => r.revoked_epoch === null && leaving.has(r.commitment)).map((r) => r.commitment);
  if (change.revoke && !removed.length) throw new ApiError('NOT_FOUND');
  const members = rows.results.map((r) => (r.revoked_epoch === null && !leaving.has(r.commitment) ? BigInt(r.commitment) : 0n));
  const epoch = state.epoch + 1;
  const root = new Group(members).root;
  if (root === state.root) throw new ApiError('INVALID_REQUEST');
  const next = await writeSnapshot(env, gateId, epoch, members, root);

  const operation = newOperation(
    env,
    { kind: 'advance_root', gateId, payload: { expectedEpoch: state.epoch, nextRoot: next.root.toString(), nextSnapshotHash: next.snapshotHash } },
    {
      sql: `(SELECT COALESCE(MAX(seq), 0) FROM operations WHERE gate_id = ?3 AND ${MEMBERSHIP_UPDATES}) = ?10
            AND NOT EXISTS (SELECT 1 FROM epochs WHERE gate_id = ?3 AND epoch = ?11 AND anchored_at IS NOT NULL)`,
      params: [latest?.seq ?? 0, epoch]
    }
  );
  // Everything else is written only if the operation was.
  const queued = { sql: 'EXISTS (SELECT 1 FROM operations WHERE id = ?1)', operationId: operation.id };
  const [inserted] = await env.DB.batch([
    operation.statement,
    env.DB.prepare(
      `INSERT INTO epochs (gate_id, epoch, root, snapshot_hash, object_key, member_count) SELECT ?2, ?3, ?4, ?5, ?6, ?7 WHERE ${queued.sql}
       ON CONFLICT (gate_id, epoch) DO UPDATE SET root = ?4, snapshot_hash = ?5, object_key = ?6, member_count = ?7, tx_hash = NULL`
    ).bind(operation.id, gateId, epoch, next.root.toString(), next.snapshotHash, next.objectKey, members.length),
    env.DB.prepare(`UPDATE issuer_members SET revoked_epoch = ?3 WHERE gate_id = ?2 AND revoked_epoch IS NULL AND commitment IN (SELECT value FROM json_each(?4)) AND ${queued.sql}`)
      .bind(operation.id, gateId, epoch, JSON.stringify(removed)),
    env.DB.prepare(`INSERT INTO audit_log (at, action, gate_id, detail) SELECT ?2, ?3, ?4, ?5 WHERE ${queued.sql}`)
      .bind(operation.id, now(), reason, gateId, `epoch ${epoch}`),
    ...(change.alongside?.(queued) ?? [])
  ]);
  if (inserted!.meta.changes !== 1) throw new ApiError('UPDATE_IN_PROGRESS');
  await enqueue(env, operation.id);
  return { epoch, root: next.root.toString(), operationId: operation.id };
}
