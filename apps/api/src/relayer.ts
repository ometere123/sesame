/**
 * Every chain write goes through the `operations` outbox.
 *
 * Invariants:
 *  - One relayer transaction is in flight at a time, so nonces cannot race.
 *  - The signed transaction is stored before it is broadcast. A retry rebroadcasts the same
 *    bytes; a new transaction is only built once the old one is provably unable to land.
 *  - An operation is "confirmed" only when its receipt is in a finalized block.
 *  - Proof material is deleted as soon as the operation reaches a terminal state.
 */
import {
  BaseError, decodeErrorResult, encodeFunctionData, keccak256, parseEventLogs,
  type Address, type Hex, type PublicClient
} from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { secp256k1 } from '@noble/curves/secp256k1';
import { actionGateAbi, gateRegistryAbi } from '@saesame/contracts';
import { actionGateDomain, actionGateTypes, CHAIN_ID, registryDomain, registryTypes, type ErrorCode, type RedemptionStatus } from '@saesame/types';
import { assertDeploymentIdentity, contractsOf, relayerRoute, relayerRpc } from './chain.ts';
import { ApiError, now, randomHex, type Env } from './env.ts';
import type { PumpState } from './wake.ts';

export type OperationKind = 'create_gate' | 'register_action' | 'advance_root' | 'set_paused' | 'redeem';

export interface OperationRow {
  id: string;
  seq: number;
  kind: OperationKind;
  gate_id: string;
  action_id: string | null;
  nullifier: string | null;
  ticket_commitment: string | null;
  status: RedemptionStatus;
  payload: string | null;
  status_token_hash: string | null;
  tx_hash: string | null;
  tx_nonce: number | null;
  raw_tx: string | null;
  route: string | null;
  reserved_wei: string | null;
  spent_wei: string | null;
  reason: string | null;
  attempts: number;
  lease_until: number | null;
  created_at: number;
  updated_at: number;
}

export interface Payloads {
  create_gate: { salt: Hex; root: string; snapshotHash: Hex; policyHash: Hex };
  register_action: { actionId: Hex; deadline: number; capacity: number };
  advance_root: { expectedEpoch: number; nextRoot: string; nextSnapshotHash: Hex };
  set_paused: { paused: boolean };
  redeem: { actionId: Hex; epoch: number; nullifier: string; ticketCommitment: Hex; points: string[] };
}

interface OperationInput<K extends OperationKind> {
  kind: K;
  gateId: string;
  payload: Payloads[K];
  actionId?: string;
  nullifier?: string;
  ticketCommitment?: string;
  statusTokenHash?: string;
}

/**
 * The statement that queues an operation, for callers that must write it together with other rows.
 * With `onlyIf`, nothing is queued unless the condition holds inside the same transaction; its
 * parameters are numbered from ?10. Call `enqueue` once the statement has been run.
 */
export function newOperation<K extends OperationKind>(env: Env, input: OperationInput<K>, onlyIf?: { sql: string; params: Array<string | number> }) {
  const id = randomHex(16).slice(2);
  const statement = env.DB.prepare(
    `INSERT INTO operations (id, seq, kind, gate_id, action_id, nullifier, ticket_commitment, status, payload, status_token_hash, created_at, updated_at)
     SELECT ?1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM operations), ?2, ?3, ?4, ?5, ?6, 'queued', ?7, ?8, ?9, ?9
     WHERE ${onlyIf?.sql ?? '1'}`
  ).bind(id, input.kind, input.gateId, input.actionId ?? null, input.nullifier ?? null, input.ticketCommitment ?? null, JSON.stringify(input.payload), input.statusTokenHash ?? null, now(), ...(onlyIf?.params ?? []));
  return { id, statement };
}

export async function createOperation<K extends OperationKind>(env: Env, input: OperationInput<K>): Promise<string> {
  const { id, statement } = newOperation(env, input);
  await statement.run();
  await enqueue(env, id);
  return id;
}

/** A failed send is recovered by the scheduled sweep, so it must not fail the request. */
export async function enqueue(env: Env, operationId: string, delaySeconds = 0, hop = 0): Promise<void> {
  try {
    await env.JOBS.send({ operationId, hop }, delaySeconds ? { delaySeconds } : undefined);
  } catch {
    console.warn(JSON.stringify({ event: 'enqueue_failed' }));
  }
}

const MIN_GAS_PRICE = 100_000_000n;

// The default table for signing costs about 20 ms of CPU the first time a key is used in an
// isolate. A smaller one costs about 6 ms and makes each later signature only slightly slower.
secp256k1.ProjectivePoint.BASE._setWindowSize(4);

// Deriving an account from its key is real work, so each isolate does it once per key.
const accounts = new Map<string, PrivateKeyAccount>();
function accountOf(key: string): PrivateKeyAccount {
  let account = accounts.get(key);
  if (!account) accounts.set(key, (account = privateKeyToAccount(key as Hex)));
  return account;
}

/** Transactions awaiting finality at once, never two for the same gate. */
const MAX_IN_FLIGHT = 6;
/** Receipts looked up per call, so one invocation stays small. */
const RECONCILES_PER_PUMP = 3;

const REVERT_REASONS: Record<string, ErrorCode> = {
  AlreadyRedeemed: 'NULLIFIER_USED',
  BadProof: 'BAD_PROOF',
  StaleEpoch: 'STALE_ROOT',
  StaleExpectation: 'STALE_ROOT',
  GateIsPaused: 'GATE_PAUSED',
  ActionClosed: 'ACTION_CLOSED',
  CapacityReached: 'CAPACITY_REACHED'
};
const REVERT_ABI = [...gateRegistryAbi, ...actionGateAbi].filter((item) => item.type === 'error');

/**
 * Names why a simulation reverted, or null if it did not revert. A plain call reports only the
 * revert data, so the error name is decoded from that with the two contracts' ABIs.
 */
function revertReason(error: unknown): ErrorCode | 'REVERTED' | null {
  if (!(error instanceof BaseError)) return null;
  const carrier = error.walk((e) => hexData(e) !== null);
  const data = carrier ? hexData(carrier) : null;
  if (data) {
    try {
      return REVERT_REASONS[decodeErrorResult({ abi: REVERT_ABI, data }).errorName] ?? 'REVERTED';
    } catch {
      return 'REVERTED';
    }
  }
  return /revert/i.test(error.message) ? 'REVERTED' : null;
}

/** Revert data as nodes hand it over: on the error itself, or one level down. */
function hexData(error: unknown): Hex | null {
  const data = (error as { data?: unknown }).data;
  const value = typeof data === 'string' ? data : (data as { data?: unknown } | undefined)?.data;
  return typeof value === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(value) ? (value as Hex) : null;
}

async function buildCall(env: Env, client: PublicClient, op: OperationRow): Promise<{ to: Address; data: Hex }> {
  if (!env.ISSUER_SIGNING_KEY) throw new ApiError('NOT_CONFIGURED');
  const contracts = contractsOf(env);
  const gateId = op.gate_id as Hex;
  const issuer = accountOf(env.ISSUER_SIGNING_KEY);
  const nonceNow = async () =>
    (await client.readContract({ address: contracts.registry, abi: gateRegistryAbi, functionName: 'getGate', args: [gateId] }));

  switch (op.kind) {
    case 'create_gate': {
      const p = JSON.parse(op.payload!) as Payloads['create_gate'];
      const signature = await issuer.signTypedData({
        domain: registryDomain(contracts.registry, CHAIN_ID),
        types: registryTypes,
        primaryType: 'CreateGate',
        message: { salt: p.salt, root: BigInt(p.root), snapshotHash: p.snapshotHash, policyHash: p.policyHash }
      });
      return { to: contracts.registry, data: encodeFunctionData({ abi: gateRegistryAbi, functionName: 'createGate', args: [issuer.address, p.salt, BigInt(p.root), p.snapshotHash, p.policyHash, signature] }) };
    }
    case 'register_action': {
      const p = JSON.parse(op.payload!) as Payloads['register_action'];
      const signature = await issuer.signTypedData({
        domain: actionGateDomain(contracts.actionGate, CHAIN_ID),
        types: actionGateTypes,
        primaryType: 'RegisterAction',
        message: { gateId, actionId: p.actionId, deadline: BigInt(p.deadline), capacity: p.capacity }
      });
      return { to: contracts.actionGate, data: encodeFunctionData({ abi: actionGateAbi, functionName: 'registerAction', args: [gateId, p.actionId, BigInt(p.deadline), p.capacity, signature] }) };
    }
    case 'advance_root': {
      const p = JSON.parse(op.payload!) as Payloads['advance_root'];
      const gate = await nonceNow();
      const signature = await issuer.signTypedData({
        domain: registryDomain(contracts.registry, CHAIN_ID),
        types: registryTypes,
        primaryType: 'AdvanceRoot',
        message: { gateId, expectedOldRoot: gate.root, expectedEpoch: BigInt(p.expectedEpoch), nextRoot: BigInt(p.nextRoot), nextSnapshotHash: p.nextSnapshotHash, nonce: gate.nonce }
      });
      return { to: contracts.registry, data: encodeFunctionData({ abi: gateRegistryAbi, functionName: 'advanceRoot', args: [gateId, gate.root, BigInt(p.expectedEpoch), BigInt(p.nextRoot), p.nextSnapshotHash, signature] }) };
    }
    case 'set_paused': {
      const p = JSON.parse(op.payload!) as Payloads['set_paused'];
      const gate = await nonceNow();
      const signature = await issuer.signTypedData({
        domain: registryDomain(contracts.registry, CHAIN_ID),
        types: registryTypes,
        primaryType: 'SetPaused',
        message: { gateId, paused: p.paused, nonce: gate.nonce }
      });
      return { to: contracts.registry, data: encodeFunctionData({ abi: gateRegistryAbi, functionName: 'setPaused', args: [gateId, p.paused, signature] }) };
    }
    case 'redeem': {
      const p = JSON.parse(op.payload!) as Payloads['redeem'];
      const points = p.points.map(BigInt) as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
      return { to: contracts.actionGate, data: encodeFunctionData({ abi: actionGateAbi, functionName: 'redeem', args: [gateId, p.actionId, BigInt(p.epoch), BigInt(p.nullifier), p.ticketCommitment, points] }) };
    }
  }
}

async function finish(env: Env, op: OperationRow, status: 'confirmed' | 'rejected', fields: { reason?: string; spentWei?: bigint } = {}): Promise<void> {
  const update = env.DB.prepare(
    `UPDATE operations SET status = ?2, reason = ?3, spent_wei = ?4, payload = NULL, raw_tx = NULL, reserved_wei = NULL, lease_until = NULL, updated_at = ?5
     WHERE id = ?1 AND status NOT IN ('confirmed','rejected')`
  ).bind(op.id, status, fields.reason ?? null, fields.spentWei?.toString() ?? null, now());
  if (status !== 'confirmed' || (op.kind !== 'advance_root' && op.kind !== 'create_gate')) {
    await update.run();
    return;
  }
  // The epoch this operation published. In one transaction with the status, because a snapshot
  // marked as anchored can no longer be replaced.
  const epoch = op.kind === 'create_gate' ? 1 : (JSON.parse(op.payload!) as Payloads['advance_root']).expectedEpoch + 1;
  await env.DB.batch([
    update,
    env.DB.prepare('UPDATE epochs SET anchored_at = ?3, tx_hash = ?4 WHERE gate_id = ?1 AND epoch = ?2 AND anchored_at IS NULL').bind(op.gate_id, epoch, now(), op.tx_hash)
  ]);
}

async function spentAndReserved(env: Env): Promise<bigint> {
  // Summed by the database, so the cost to the Worker does not grow with history. In floating point,
  // because wei can exceed SQLite's integers; the error is a few wei in a budget of 10^17.
  const row = await env.DB.prepare('SELECT TOTAL(CAST(COALESCE(spent_wei, reserved_wei) AS REAL)) AS wei FROM operations').first<{ wei: number }>();
  return BigInt(Math.ceil(row?.wei ?? 0));
}

/** Gas budget left for new work, after everything spent and everything in flight. */
export async function remainingBudget(env: Env): Promise<bigint> {
  return BigInt(env.RELAYER_MAX_GAS_BUDGET_WEI || '0') - (await spentAndReserved(env));
}

/** True when the operation reached an end, or went back to be sent again. */
async function reconcile(env: Env, client: PublicClient, op: OperationRow): Promise<boolean> {
  const hash = op.tx_hash as Hex;
  const [receipt, finalized] = await Promise.all([
    client.getTransactionReceipt({ hash }).catch((error: Error) => {
      if (error.name === 'TransactionReceiptNotFoundError') return null;
      throw new ApiError('CHAIN_UNAVAILABLE');
    }),
    client.getBlock({ blockTag: 'finalized' })
  ]);
  if (receipt) {
    if (receipt.blockNumber > finalized.number) {
      // To the back of the line, so the others get looked at.
      await env.DB.prepare('UPDATE operations SET updated_at = ?2 WHERE id = ?1').bind(op.id, now()).run();
      return false;
    }
    const spentWei = receipt.gasUsed * receipt.effectiveGasPrice;
    if (receipt.status === 'success') {
      if (op.kind === 'redeem' && parseEventLogs({ abi: actionGateAbi, logs: receipt.logs, eventName: 'Redeemed' }).length !== 1) {
        await finish(env, op, 'rejected', { reason: 'INTERNAL', spentWei });
      } else {
        await finish(env, op, 'confirmed', { spentWei });
      }
      return true;
    }
    await finish(env, op, 'rejected', { reason: op.kind === 'redeem' && (await redeemedElsewhere(env, client, op)) ? 'NULLIFIER_USED' : 'REVERTED', spentWei });
    return true;
  }

  const relayer = accountOf(env.RELAYER_PRIVATE_KEY!);
  const used = await client.getTransactionCount({ address: relayer.address, blockTag: 'finalized' });
  if (used > op.tx_nonce!) {
    // Another transaction took this nonce, so ours can never be included.
    if (op.kind === 'redeem' && (await redeemedElsewhere(env, client, op))) {
      await finish(env, op, 'confirmed', { spentWei: 0n });
      return true;
    }
    await env.DB.prepare(`UPDATE operations SET status = 'queued', tx_hash = NULL, tx_nonce = NULL, raw_tx = NULL, reserved_wei = NULL, updated_at = ?2 WHERE id = ?1`)
      .bind(op.id, now())
      .run();
    return true;
  }
  await env.DB.prepare(`UPDATE operations SET status = 'reconciling', updated_at = ?2 WHERE id = ?1`).bind(op.id, now()).run();
  await client.sendRawTransaction({ serializedTransaction: op.raw_tx as Hex }).catch(() => undefined);
  return false;
}

/** True when this exact ticket is already recorded, e.g. a copied proof landed first. */
async function redeemedElsewhere(env: Env, client: PublicClient, op: OperationRow): Promise<boolean> {
  const { actionGate } = contractsOf(env);
  const ticket = await client.readContract({
    address: actionGate,
    abi: actionGateAbi,
    functionName: 'ticketOf',
    args: [op.gate_id as Hex, op.action_id as Hex, BigInt(op.nullifier!)],
    blockTag: 'finalized'
  });
  return ticket === op.ticket_commitment;
}

/** True when the operation was sent or settled; false when it has to wait. */
async function submit(env: Env, client: PublicClient, op: OperationRow): Promise<boolean> {
  if (!env.RELAYER_PRIVATE_KEY) throw new ApiError('NOT_CONFIGURED');
  const relayer = accountOf(env.RELAYER_PRIVATE_KEY!);
  const call = await buildCall(env, client, op);

  const [simulated, estimated] = await Promise.allSettled([
    client.call({ account: relayer.address, ...call }),
    client.estimateGas({ account: relayer.address, ...call })
  ]);
  if (simulated.status === 'rejected' || estimated.status === 'rejected') {
    // The simulation's error names the revert, so it is read first.
    const error: unknown = simulated.status === 'rejected' ? simulated.reason : (estimated as PromiseRejectedResult).reason;
    const reason = revertReason(error);
    if (!reason) throw new ApiError('CHAIN_UNAVAILABLE');
    if (op.kind === 'redeem' && reason === 'NULLIFIER_USED' && (await redeemedElsewhere(env, client, op))) await finish(env, op, 'confirmed', { spentWei: 0n });
    else await finish(env, op, 'rejected', { reason });
    return true;
  }

  const gasLimit = (estimated.value * 12n) / 10n;
  // A load-balanced RPC can lag on "pending", so the nonces already handed out are counted too.
  const [quoted, balance, pending] = await Promise.all([
    client.getGasPrice(),
    client.getBalance({ address: relayer.address }),
    client.getTransactionCount({ address: relayer.address, blockTag: 'pending' })
  ]);
  // BSC testnet rejects transactions priced below 0.1 gwei, and some nodes report 0.
  const gasPrice = quoted > MIN_GAS_PRICE ? quoted : MIN_GAS_PRICE;
  const reserved = gasLimit * gasPrice;
  if ((await spentAndReserved(env)) + reserved > BigInt(env.RELAYER_MAX_GAS_BUDGET_WEI || '0')) {
    await finish(env, op, 'rejected', { reason: 'BUDGET_EXHAUSTED' });
    return true;
  }
  if (balance < reserved) return false; // stays queued until funded

  const handedOut = await env.DB.prepare(`SELECT MAX(tx_nonce) AS n FROM operations WHERE status IN ('submitted','reconciling')`).first<{ n: number | null }>();
  const nonce = Math.max(pending, (handedOut?.n ?? -1) + 1);
  const raw = await relayer.signTransaction({ chainId: CHAIN_ID, type: 'legacy', to: call.to, data: call.data, gas: gasLimit, gasPrice, nonce, value: 0n });
  const stored = await env.DB.prepare(
    `UPDATE operations SET status = 'submitted', tx_hash = ?2, tx_nonce = ?3, raw_tx = ?4, reserved_wei = ?5, attempts = attempts + 1, updated_at = ?6, route = ?7 WHERE id = ?1 AND status = 'queued'`
  )
    .bind(op.id, keccak256(raw), nonce, raw, reserved.toString(), now(), relayerRoute(env))
    .run();
  // Another worker took this operation after our lease ran out. Its transaction is the one on record.
  if (stored.meta.changes !== 1) return false;
  // If this throws, the sweep rebroadcasts the stored bytes.
  await client.sendRawTransaction({ serializedTransaction: raw }).catch(() => undefined);
  return true;
}

/** How long a pass keeps the others out without renewing. */
const LEASE_SECONDS = 45;

/**
 * Moves the queue along for a visitor who is waiting, on the direct route only. Work left in
 * `waitUntil` is stopped 30 seconds after the answer, and a pass through the mixnet can take longer.
 * There the queue, which `newOperation`'s callers wake, does this.
 */
export function nudge(env: Env, context: { waitUntil(work: Promise<unknown>): void }): void {
  if (relayerRoute(env) === 'direct') context.waitUntil(pump(env).catch(() => undefined));
}

/**
 * Advances open operations: looks up a few in flight and sends the next one that is free to go.
 * Operations of one gate run strictly in order, because each depends on the one before; different
 * gates do not wait for each other. Safe to call concurrently and repeatedly: a database lease
 * admits one worker, and every step is idempotent. 'moved' and 'open' mean work remains, after a
 * pass that did or did not send or finish something; 'busy' means another worker holds the lease.
 */
export async function pump(env: Env): Promise<PumpState> {
  const holder = randomHex(16);
  const at = now();
  const lock = await env.DB.prepare('UPDATE relayer_lock SET holder = ?1, expires_at = ?2 WHERE id = 1 AND expires_at < ?3').bind(holder, at + LEASE_SECONDS, at).run();
  if (lock.meta.changes !== 1) return 'busy';
  // A pass through the mixnet can outlast the lease, so it renews it while it runs. A pass that is
  // stopped part way stops renewing, and the others wait seconds for it, not minutes.
  const renew = setInterval(() => {
    void env.DB.prepare('UPDATE relayer_lock SET expires_at = ?1 WHERE id = 1 AND holder = ?2').bind(now() + LEASE_SECONDS, holder).run().catch(() => undefined);
  }, (LEASE_SECONDS * 1000) / 3);
  try {
    const inFlight = (await env.DB.prepare(`SELECT * FROM operations WHERE status IN ('submitted','reconciling') ORDER BY updated_at, seq`).all<OperationRow>()).results;
    // The oldest queued operation whose gate has nothing earlier still open.
    const next =
      inFlight.length < MAX_IN_FLIGHT
        ? await env.DB.prepare(
            `SELECT * FROM operations o WHERE o.status = 'queued' AND NOT EXISTS (
               SELECT 1 FROM operations e WHERE e.gate_id = o.gate_id AND e.seq < o.seq AND e.status IN ('queued','submitted','reconciling'))
             AND NOT EXISTS (SELECT 1 FROM operations f WHERE f.gate_id = o.gate_id AND f.status IN ('submitted','reconciling'))
             ORDER BY o.seq LIMIT 1`
          ).first<OperationRow>()
        : null;
    if (!next && inFlight.length === 0) return 'idle';
    const client = relayerRpc(env);
    await assertDeploymentIdentity(env, client);
    let moved = next ? await submit(env, client, next) : false;
    for (const op of inFlight.slice(0, RECONCILES_PER_PUMP)) moved = (await reconcile(env, client, op)) || moved;
    const open = await env.DB.prepare(`SELECT 1 AS one FROM operations WHERE status IN ('submitted','reconciling','queued') LIMIT 1`).first();
    return open === null ? 'idle' : moved ? 'moved' : 'open';
  } finally {
    clearInterval(renew);
    await env.DB.prepare('UPDATE relayer_lock SET holder = NULL, expires_at = 0 WHERE id = 1 AND holder = ?1').bind(holder).run();
  }
}

export const relayerAddress = (env: Env): Address | null =>
  env.RELAYER_PRIVATE_KEY ? accountOf(env.RELAYER_PRIVATE_KEY).address : null;
export const issuerAddress = (env: Env): Address | null =>
  env.ISSUER_SIGNING_KEY ? accountOf(env.ISSUER_SIGNING_KEY).address : null;
