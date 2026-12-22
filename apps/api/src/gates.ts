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
import { createOperation, issuerAddress } from './relayer.ts';

export const allowedOrigins = (env: Env): string[] => (env.APP_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export const audit = (env: Env, action: string, gateId: string, detail: string) =>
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

/** Stores a new gate and queues its creation and actions on chain. */
export async function createGate(env: Env, input: NewGate) {
  const allowed = new Set(allowedOrigins(env));
  if (!input.audiences.every((a) => allowed.has(a))) throw new ApiError('INVALID_REQUEST');
  if (!input.resources.every((r) => r.audiences.every((a) => input.audiences.includes(a)))) throw new ApiError('INVALID_REQUEST');
  const { members } = input;
  if (members.some((m) => m === 0n) || new Set(members).size !== members.length || members.length > MAX_MEMBERS) throw new ApiError('INVALID_REQUEST');
  const address = issuerAddress(env);
  if (!address) throw new ApiError('NOT_CONFIGURED');
  const salt = gateSaltFor(input.name);
  const gateId = gateIdFor(address, salt);
  if (await env.DB.prepare('SELECT 1 AS one FROM gates WHERE gate_id = ?1 OR name = ?2').bind(gateId, input.name).first()) {
    throw new ApiError('INVALID_REQUEST');
  }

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

  for (const resource of input.resources) {
    const objectKey = `content/${gateId}/${resource.id}`;
    await env.CONTENT.put(objectKey, resource.body);
    await env.DB.prepare('INSERT OR REPLACE INTO resources (resource_id, gate_id, title, object_key, sha256) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(`${gateId}:${resource.id}`, gateId, resource.title, objectKey, await sha256Hex(resource.body))
      .run();
  }
  const first = await storeEpoch(env, gateId, 1, members);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO gates (gate_id, name, policy, policy_hash, issuer, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(gateId, input.name, policy, policyHash, address, now()),
    // One statement for the whole group: a statement per member costs Worker CPU for each.
    env.DB.prepare('INSERT INTO issuer_members (gate_id, position, commitment) SELECT ?1, key, value FROM json_each(?2)').bind(gateId, JSON.stringify(members.map(String)))
  ]);

  const operations = [
    await createOperation(env, { kind: 'create_gate', gateId, payload: { salt, root: first.root.toString(), snapshotHash: first.snapshotHash, policyHash } })
  ];
  for (const action of actions) {
    operations.push(
      await createOperation(env, { kind: 'register_action', gateId, actionId: action.id, payload: { actionId: action.id, deadline: action.deadline, capacity: action.capacity } })
    );
  }
  await audit(env, 'gate.create', gateId, `${members.length} members`);
  return { gateId, policyHash, root: first.root.toString(), actionIds: actions.map((a) => a.id), operations };
}

/** One membership update may wait for the chain at a time. Call before changing membership. */
export async function assertNoPendingUpdate(env: Env, gateId: Hex) {
  const pending = await env.DB.prepare(`SELECT 1 AS one FROM operations WHERE gate_id = ?1 AND kind IN ('create_gate','advance_root') AND status IN ('queued','submitted','reconciling')`)
    .bind(gateId)
    .first();
  if (pending) throw new ApiError('UPDATE_IN_PROGRESS');
}

/** Builds the next epoch from the current membership and queues the on-chain update. */
export async function publishNextEpoch(env: Env, gateId: Hex, reason: string) {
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
