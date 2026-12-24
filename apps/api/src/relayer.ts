/**
 * Every chain write goes through the `operations` outbox.
 *
 * Each relayer key is a lane with its own lease and its own sequence of nonces. Lanes work side by
 * side and share one gas budget.
 *
 * Invariants:
 *  - Only the holder of a lane's lease hands out its nonces, and a transaction is recorded only
 *    while that lease is still held, so nonces cannot race. A unique index backs this up.
 *  - Redemptions of one gate run side by side. Anything that changes the gate waits until every
 *    earlier operation of that gate is final, and everything later waits for it. The one exception
 *    is a new gate's actions: they follow its creation in the same lane, where nonces fix the order.
 *  - The signed transaction is stored before it is broadcast. A retry rebroadcasts the same
 *    bytes; a new transaction is only built once the old one is provably unable to land.
 *  - The budget is checked in the statement that stores the transaction, so lanes cannot jointly
 *    exceed it.
 *  - A sponsor may pay for a transaction that is alone in its lane. The relayer sets the same money
 *    aside as if it paid itself. If the sponsor does not deliver in time, the same call goes out again
 *    under the same nonce at the relayer's cost, so at most one of the two can land.
 *  - An operation is "confirmed" only when its receipt is in a finalized block.
 *  - Proof material is deleted as soon as the operation reaches a terminal state.
 */
import {
  BaseError, decodeErrorResult, encodeFunctionData, keccak256, numberToHex, parseEventLogs, parseTransaction,
  type Address, type Hex, type PublicClient
} from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { secp256k1 } from '@noble/curves/secp256k1';
import { actionGateAbi, gateRegistryAbi } from '@saesame/contracts';
import { actionGateDomain, actionGateTypes, CHAIN_ID, registryDomain, registryTypes, type ErrorCode, type RedemptionStatus } from '@saesame/types';
import { assertDeploymentIdentity, contractsOf, read, relayerRoute, relayerRpc, relayUrls } from './chain.ts';
import { ApiError, now, randomHex, type Env } from './env.ts';
import { nextWake, type PumpState } from './wake.ts';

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
  /** The address that sends it, in lower case; null for the first key's rows from before lanes. */
  relayer: string | null;
  /** When its receipt was first seen, before the block was final. */
  mined_at: number | null;
  /** The transaction a sponsor was asked to pay for, also after the relayer replaced it. */
  sponsored_hash: string | null;
  /** Until when the sponsor has time; null once the relayer pays. */
  sponsored_until: number | null;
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
 * parameters are numbered from ?10. Call `wake` once the statement has been run.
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

export async function createOperation<K extends OperationKind>(env: Env, input: OperationInput<K>, alongside: D1PreparedStatement[] = []): Promise<string> {
  const { id, statement } = newOperation(env, input);
  await env.DB.batch([statement, ...alongside]);
  await wake(env);
  return id;
}

/** A wake-up this overdue counts as lost and another may be sent. One too many does no harm. */
const WAKE_LOST_MS = 5_000;

/**
 * Asks the queue to run the relayer, now or later, unless an earlier wake-up is already on its way.
 * The consumer clears that record before it reads the outbox, so an operation written before this
 * call is always seen. A failed send is recovered by the scheduled job, so nothing here fails the
 * caller. Messages say nothing about what is waiting: the database does.
 */
export async function wake(env: Env, delaySeconds = 0, hop = 0): Promise<void> {
  const at = Date.now();
  const due = at + delaySeconds * 1000;
  try {
    const first = await env.DB.prepare('UPDATE relayer_wake SET at = ?1 WHERE id = 1 AND (at = 0 OR at > ?1 OR at < ?2)').bind(due, at - WAKE_LOST_MS).run();
    if (first.meta.changes !== 1) return;
    await env.JOBS.send({ hop }, delaySeconds ? { delaySeconds } : undefined);
  } catch {
    console.warn(JSON.stringify({ event: 'enqueue_failed' }));
    await env.DB.prepare('UPDATE relayer_wake SET at = 0 WHERE id = 1').run().catch(() => undefined);
  }
}

/** Called by the queue consumer before anything else. */
export const awake = (env: Env) => env.DB.prepare('UPDATE relayer_wake SET at = 0 WHERE id = 1').run();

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

export interface Lane {
  account: PrivateKeyAccount;
  /** The address in lower case, as stored with each operation. */
  id: string;
  /** The first key also answers for operations from before there were several. */
  first: boolean;
}

/** The configured relayer keys, first key first. */
export function relayerLanes(env: Env): Lane[] {
  const keys = [env.RELAYER_PRIVATE_KEY, env.RELAYER_PRIVATE_KEY_2, env.RELAYER_PRIVATE_KEY_3, env.RELAYER_PRIVATE_KEY_4].map((key) => key?.trim()).filter((key): key is string => Boolean(key));
  const lanes = [...new Set(keys)].map((key, i) => {
    const account = accountOf(key);
    return { account, id: account.address.toLowerCase(), first: i === 0 };
  });
  return lanes;
}

/** Transactions one key may have waiting for finality. Nodes keep about this many per sender. */
const MAX_IN_FLIGHT = 16;
/** Transactions signed per invocation, by one key and by all: signing is most of the Worker's CPU time. */
const SENDS_PER_KEY = 8;
const SENDS_PER_CALL = 16;
/** Looks at the chain per invocation, and the pause between them: about one finality time in all. */
const ROUNDS_PER_CALL = 5;
const PAUSE_MS = 800;
/** Signed at most this often. A transaction that keeps failing on chain is then given up. */
const MAX_ATTEMPTS = 3;
/** How long a key without gas is left alone, and one whose calls failed while others may still work. */
const UNFUNDED_SECONDS = 60;
const FAILED_SECONDS = 15;
/**
 * Gas limit for registering an action right behind its gate's creation, when it cannot be estimated
 * because the gate is not there yet. It uses about 80,000; what is not used is not paid for.
 */
const CHAINED_ACTION_GAS = 160_000n;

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
    `UPDATE operations SET status = ?2, reason = ?3, spent_wei = ?4, payload = NULL, raw_tx = NULL, reserved_wei = NULL, lease_until = NULL, sponsored_until = NULL, updated_at = ?5
     WHERE id = ?1 AND status NOT IN ('confirmed','rejected')`
  ).bind(op.id, status, fields.reason ?? null, fields.spentWei === undefined ? op.spent_wei : (BigInt(op.spent_wei ?? 0) + fields.spentWei).toString(), now());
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

/** Gas paid so far and gas set aside for what is on its way, over all keys. */
const COMMITTED_WEI = `TOTAL(CAST(COALESCE(spent_wei, '0') AS REAL) + CAST(COALESCE(reserved_wei, '0') AS REAL))`;

async function spentAndReserved(env: Env): Promise<bigint> {
  // Summed by the database, so the cost to the Worker does not grow with history. In floating point,
  // because wei can exceed SQLite's integers; the error is a few wei in a budget of 10^17.
  const row = await env.DB.prepare(`SELECT ${COMMITTED_WEI} AS wei FROM operations`).first<{ wei: number }>();
  return BigInt(Math.ceil(row?.wei ?? 0));
}

/** Gas budget left for new work, after everything spent and everything in flight. */
export async function remainingBudget(env: Env): Promise<bigint> {
  return BigInt(env.RELAYER_MAX_GAS_BUDGET_WEI || '0') - (await spentAndReserved(env));
}

/** Back to the outbox, to be signed again by whichever key is free. */
async function requeue(env: Env, op: OperationRow, spentWei = 0n): Promise<void> {
  await env.DB.prepare(
    `UPDATE operations SET status = 'queued', relayer = NULL, tx_hash = NULL, tx_nonce = NULL, raw_tx = NULL, reserved_wei = NULL, mined_at = NULL, sponsored_hash = NULL, sponsored_until = NULL, spent_wei = ?3, updated_at = ?2
     WHERE id = ?1 AND status IN ('submitted','reconciling')`
  )
    .bind(op.id, now(), op.spent_wei || spentWei ? (BigInt(op.spent_wei ?? 0) + spentWei).toString() : null)
    .run();
}

/**
 * Why a transaction failed on chain, found by trying the same call again. Null when it would now
 * succeed, as for an action whose gate was not there yet.
 */
async function revertOf(env: Env, client: PublicClient, lane: Lane, op: OperationRow): Promise<ErrorCode | 'REVERTED' | null> {
  try {
    await client.call({ account: lane.account.address, ...(await buildCall(env, client, op)) });
    return null;
  } catch (error) {
    const reason = revertReason(error);
    if (!reason) throw new ApiError('CHAIN_UNAVAILABLE');
    return reason;
  }
}

/** Looks up everything this key has on its way. True when anything reached an end or was requeued. */
async function reconcile(env: Env, client: PublicClient, lane: Lane, holder: string, ops: OperationRow[]): Promise<boolean> {
  if (!ops.length) return false;
  const receiptFor = (hash: string) =>
    client.getTransactionReceipt({ hash: hash as Hex }).catch((error: Error) => {
      if (error.name === 'TransactionReceiptNotFoundError') return null;
      throw new ApiError('CHAIN_UNAVAILABLE');
    });
  const receiptOf = async (op: OperationRow) => {
    const other = op.sponsored_hash && op.sponsored_hash !== op.tx_hash ? op.sponsored_hash : null;
    const [own, sponsored] = await Promise.all([receiptFor(op.tx_hash!), other ? receiptFor(other) : null]);
    return own ?? sponsored;
  };
  // A key that was taken out of the configuration may still have transactions on their way.
  const senders = [...new Set(ops.map((op) => op.relayer ?? lane.id))];
  const [finalized, receipts, counts] = await read(
    Promise.all([
      client.getBlock({ blockTag: 'finalized' }),
      Promise.all(ops.map(receiptOf)),
      Promise.all(senders.map((address) => client.getTransactionCount({ address: address as Address, blockTag: 'finalized' })))
    ])
  );
  const used = new Map(senders.map((address, i) => [address, counts[i]!]));

  const moved = await Promise.all(
    ops.map(async (op, i): Promise<boolean> => {
      let receipt = receipts[i] ?? null;
      const replaced = !receipt && used.get(op.relayer ?? lane.id)! > op.tx_nonce!;
      // Nodes behind one address can disagree for a moment, so a missing receipt is asked for twice.
      if (replaced) receipt = await receiptOf(op);
      if (receipt) {
        if (receipt.blockNumber > finalized.number) {
          await env.DB.prepare('UPDATE operations SET mined_at = COALESCE(mined_at, ?2), updated_at = ?2 WHERE id = ?1').bind(op.id, now()).run();
          return false;
        }
        if (receipt.transactionHash !== op.tx_hash) {
          // The sponsor delivered after all, before the replacement could land.
          op.tx_hash = receipt.transactionHash;
          await env.DB.prepare('UPDATE operations SET tx_hash = ?2 WHERE id = ?1').bind(op.id, op.tx_hash).run();
        }
        const spentWei = receipt.gasUsed * receipt.effectiveGasPrice;
        if (receipt.status === 'success') {
          const recorded = op.kind !== 'redeem' || parseEventLogs({ abi: actionGateAbi, logs: receipt.logs, eventName: 'Redeemed' }).length === 1;
          await finish(env, op, recorded ? 'confirmed' : 'rejected', { spentWei, ...(recorded ? {} : { reason: 'INTERNAL' }) });
          return true;
        }
        const reason = await revertOf(env, client, lane, op);
        if (reason === null && op.attempts < MAX_ATTEMPTS) await requeue(env, op, spentWei);
        else await finish(env, op, 'rejected', { reason: reason ?? 'REVERTED', spentWei });
        return true;
      }
      if (replaced) {
        // Another transaction took this nonce, so ours can never be included.
        if (op.kind === 'redeem' && (await redeemedElsewhere(env, client, op))) await finish(env, op, 'confirmed', { spentWei: 0n });
        else await requeue(env, op);
        return true;
      }
      await env.DB.prepare(`UPDATE operations SET status = 'reconciling', mined_at = NULL, updated_at = ?2 WHERE id = ?1`).bind(op.id, now()).run();
      const late = op.sponsored_until !== null && op.sponsored_until <= now() && op.relayer === lane.id;
      const raw = late ? await payOurselves(env, lane, holder, op) : (op.raw_tx as Hex);
      if (raw) await client.sendRawTransaction({ serializedTransaction: raw }).catch(() => undefined);
      return late;
    })
  );
  return moved.some(Boolean);
}

/** How long a sponsor has to get a transaction into a block, and how long it is left alone if it did not. */
const SPONSOR_SECONDS = 20;
const UNSPONSORED_SECONDS = 600;

/**
 * Whether a sponsor pays for this call. Any doubt or failure is a no. Asked only over the relays, so
 * the question leaves from a mixnet exit like everything else the relayer sends.
 */
async function sponsored(env: Env, client: PublicClient, lane: Lane, call: { to: Address; data: Hex }, gas: bigint): Promise<boolean> {
  if (env.GAS_SPONSOR !== 'megafuel' || relayerRoute(env) !== 'mixnet') return false;
  const row = await env.DB.prepare('SELECT unsponsored_until AS until FROM relayer_lanes WHERE address = ?1').bind(lane.id).first<{ until: number }>();
  if ((row?.until ?? 0) > now()) return false;
  const params = [{ from: lane.account.address, to: call.to, value: '0x0', data: call.data, gas: numberToHex(gas) }];
  const answer = await client.request({ method: 'pm_isSponsorable' as never, params: params as never }).catch(() => null);
  return (answer as { sponsorable?: unknown } | null)?.sponsorable === true;
}

/**
 * Signs the call of a transaction the sponsor did not deliver again, with the same nonce, for the
 * money that was set aside. Null if another worker has the lane by now.
 */
async function payOurselves(env: Env, lane: Lane, holder: string, op: OperationRow): Promise<Hex | null> {
  const tx = parseTransaction(op.raw_tx as Hex);
  const gasPrice = BigInt(op.reserved_wei!) / tx.gas!;
  const raw = await lane.account.signTransaction({ chainId: CHAIN_ID, type: 'legacy', to: tx.to!, data: tx.data!, gas: tx.gas!, gasPrice, nonce: op.tx_nonce!, value: 0n });
  const [stored] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE operations SET tx_hash = ?2, raw_tx = ?3, sponsored_until = NULL, updated_at = ?4
       WHERE id = ?1 AND tx_hash = ?5 AND status IN ('submitted','reconciling') AND EXISTS (SELECT 1 FROM relayer_lanes WHERE address = ?6 AND holder = ?7)`
    ).bind(op.id, keccak256(raw), raw, now(), op.tx_hash, lane.id, holder),
    env.DB.prepare('UPDATE relayer_lanes SET unsponsored_until = ?2 WHERE address = ?1').bind(lane.id, now() + UNSPONSORED_SECONDS)
  ]);
  return stored!.meta.changes === 1 ? raw : null;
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

/** For a statement whose ?1 is the lane and ?3 the list of all lanes. */
const FREE = `o.status = 'queued'
  AND (o.relayer IS NULL OR o.relayer = ?1 OR o.relayer NOT IN (SELECT value FROM json_each(?3)))
  AND NOT EXISTS (
    SELECT 1 FROM operations e WHERE e.gate_id = o.gate_id AND e.seq < o.seq AND e.status IN ('queued','submitted','reconciling')
      AND NOT (o.kind = 'redeem' AND e.kind = 'redeem')
      AND NOT (o.kind = 'register_action' AND e.kind IN ('create_gate','register_action') AND (e.relayer = ?1 OR (e.relayer IS NULL AND e.status = 'queued'))))`;

/**
 * Takes the oldest operations this key may send now. One statement, so two lanes cannot take the
 * same one. An operation is free to go when nothing earlier of its gate is open, except that
 * redemptions do not wait for each other, and a new gate's actions may follow its creation if this
 * same key sends both.
 */
async function take(env: Env, lane: Lane, all: Lane[], limit: number): Promise<OperationRow[]> {
  const rows = await env.DB.prepare(`UPDATE operations SET relayer = ?1, updated_at = ?2 WHERE status = 'queued' AND id IN (SELECT o.id FROM operations o WHERE ${FREE} ORDER BY o.seq LIMIT ?4) RETURNING *`)
    .bind(lane.id, now(), JSON.stringify(all.map((l) => l.id)), limit)
    .all<OperationRow>();
  return rows.results.sort((a, b) => a.seq - b.seq);
}

type Prepared = { op: OperationRow; call: { to: Address; data: Hex }; gas: bigint } | { op: OperationRow; settled: true } | { op: OperationRow; failed: unknown };

/** Simulates an operation. One the contract refuses ends here, before any gas is spent. */
async function prepare(env: Env, client: PublicClient, lane: Lane, op: OperationRow, chained: boolean): Promise<Prepared> {
  try {
    const call = await buildCall(env, client, op);
    if (chained) return { op, call, gas: CHAINED_ACTION_GAS };
    try {
      const estimated = await client.estimateGas({ account: lane.account.address, ...call });
      return { op, call, gas: (estimated * 12n) / 10n };
    } catch (error) {
      // An estimate does not always say why; a plain call does.
      const reason = (await revertOf(env, client, lane, op)) ?? revertReason(error);
      if (!reason) throw new ApiError('CHAIN_UNAVAILABLE');
      if (op.kind === 'redeem' && reason === 'NULLIFIER_USED' && (await redeemedElsewhere(env, client, op))) await finish(env, op, 'confirmed', { spentWei: 0n });
      else await finish(env, op, 'rejected', { reason });
      return { op, settled: true };
    }
  } catch (failed) {
    return { op, failed };
  }
}

/** Signs, stores and broadcasts what `take` returned. True when anything was sent or settled. */
async function submit(env: Env, client: PublicClient, lane: Lane, holder: string, ops: OperationRow[], inFlight: OperationRow[]): Promise<boolean> {
  if (!ops.length) return false;
  const { address } = lane.account;
  const before = (op: OperationRow) => [...inFlight, ...ops].filter((e) => e.gate_id === op.gate_id && e.seq < op.seq && e.kind !== 'redeem');
  const [prepared, quoted, balance, pending] = await Promise.all([
    Promise.all(ops.map((op) => prepare(env, client, lane, op, op.kind === 'register_action' && before(op).length > 0))),
    read(client.getGasPrice()),
    read(client.getBalance({ address })),
    read(client.getTransactionCount({ address, blockTag: 'pending' }))
  ]);
  // BSC testnet rejects transactions priced below 0.1 gwei, and some nodes report 0.
  const gasPrice = quoted > MIN_GAS_PRICE ? quoted : MIN_GAS_PRICE;
  const budget = BigInt(env.RELAYER_MAX_GAS_BUDGET_WEI || '0');
  // A load-balanced RPC can lag on "pending", so the nonces already handed out are counted too.
  const handedOut = await env.DB.prepare(`SELECT MAX(tx_nonce) AS n FROM operations WHERE relayer = ?1${lane.first ? ' OR relayer IS NULL' : ''}`).bind(lane.id).first<{ n: number | null }>();
  let nonce = Math.max(pending, (handedOut?.n ?? -1) + 1);
  let left = inFlight.reduce((sum, op) => sum - BigInt(op.reserved_wei ?? 0), balance);
  let moved = false;
  let failure: unknown;
  const sent = new Set(inFlight.map((op) => op.id));
  const broadcast: Array<{ raw: Hex; id: string; free: boolean }> = [];
  // How a sponsor treats several nonces of one sender is not documented, so it gets one at a time.
  const [only] = prepared;
  const free = prepared.length === 1 && inFlight.length === 0 && 'call' in only! && (await sponsored(env, client, lane, only.call, only.gas));

  for (const item of prepared) {
    const { op } = item;
    if ('settled' in item) moved = true;
    else if ('failed' in item) failure ??= item.failed;
    if (!('call' in item)) continue;
    // An action whose gate was refused or not sent waits for the next pass, which looks again.
    if (op.kind === 'register_action' && !before(op).every((e) => sent.has(e.id))) continue;
    const reserved = item.gas * gasPrice;
    if (left < reserved) {
      // For a key that has gas, or for this one once it is funded.
      await rest(env, lane, UNFUNDED_SECONDS);
      break;
    }
    const raw = await lane.account.signTransaction({ chainId: CHAIN_ID, type: 'legacy', to: item.call.to, data: item.call.data, gas: item.gas, gasPrice: free ? 0n : gasPrice, nonce, value: 0n });
    const stored = await env.DB.prepare(
      `UPDATE operations SET status = 'submitted', tx_hash = ?2, tx_nonce = ?3, raw_tx = ?4, reserved_wei = ?5, attempts = attempts + 1, updated_at = ?6, route = ?7, sponsored_hash = CASE WHEN ?12 THEN ?2 END, sponsored_until = CASE WHEN ?12 THEN ?6 + ${SPONSOR_SECONDS} END
       WHERE id = ?1 AND status = 'queued' AND relayer = ?8
         AND EXISTS (SELECT 1 FROM relayer_lanes WHERE address = ?8 AND holder = ?9)
         AND (SELECT ${COMMITTED_WEI} FROM operations) + ?10 <= ?11`
    )
      .bind(op.id, keccak256(raw), nonce, raw, reserved.toString(), now(), relayerRoute(env), lane.id, holder, Number(reserved), Number(budget), free ? 1 : 0)
      .run();
    if (stored.meta.changes === 1) {
      broadcast.push({ raw, id: op.id, free });
      sent.add(op.id);
      left -= reserved;
      nonce += 1;
    } else if ((await spentAndReserved(env)) + reserved > budget) {
      await finish(env, op, 'rejected', { reason: 'BUDGET_EXHAUSTED' });
      moved = true;
    } else {
      // Our lease ran out and another worker has this lane. What it recorded is what counts.
      break;
    }
  }
  // If this throws or stops here, the next look sends the stored bytes again.
  await Promise.all(
    broadcast.map(({ raw, id, free }) =>
      client.sendRawTransaction({ serializedTransaction: raw }).catch(async () => {
        // A sponsor that says no is not waited for: the next look pays.
        if (free) await env.DB.prepare('UPDATE operations SET sponsored_until = 0 WHERE id = ?1 AND sponsored_until IS NOT NULL').bind(id).run();
      })
    )
  );
  if (failure && !moved && !broadcast.length) throw failure;
  return moved || broadcast.length > 0;
}

/** Gives back what this key took and did not send, and lets it take nothing more for a while. */
async function rest(env: Env, lane: Lane, seconds: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(`UPDATE operations SET relayer = NULL WHERE relayer = ?1 AND status = 'queued'`).bind(lane.id),
    env.DB.prepare('UPDATE relayer_lanes SET rest_until = ?2 WHERE address = ?1').bind(lane.id, now() + seconds)
  ]);
}

/**
 * How long a pass keeps the others out of its lane without renewing: how long everyone waits after
 * one that was cut off. Too short costs nothing but time, because only the holder can record a send.
 */
const LEASE_SECONDS = 15;

/**
 * Moves the outbox along for a visitor who is waiting, on the direct route only. Work left in
 * `waitUntil` is stopped 30 seconds after the answer, and a pass through the mixnet can take longer.
 * There the queue does this.
 */
export function nudge(env: Env, context: { waitUntil(work: Promise<unknown>): void }): void {
  if (relayerRoute(env) === 'direct') context.waitUntil(advance(env).catch(() => undefined));
}

/** Runs the relayer once and arranges the next run if work remains, also when this one failed. */
export async function advance(env: Env, hop = 0): Promise<PumpState> {
  let state: PumpState = 'open';
  try {
    state = await pump(env);
    return state;
  } finally {
    const next = nextWake(state, hop);
    if (next) await wake(env, next.delaySeconds, next.hop);
  }
}

const ORDER: PumpState[] = ['more', 'moved', 'open', 'busy', 'idle'];

/**
 * Advances open operations on every lane that no other worker holds. Safe to call concurrently and
 * repeatedly: a database lease admits one worker per lane, and every step is idempotent. 'more'
 * means there is something to send at once; 'moved' and 'open' mean work remains, after a run that
 * did or did not get anywhere; 'busy' means other workers hold every lane.
 */
export async function pump(env: Env): Promise<PumpState> {
  const lanes = relayerLanes(env);
  if (!lanes.length) throw new ApiError('NOT_CONFIGURED');
  const run: Run = { hurry: false, sends: SENDS_PER_CALL };
  const results = await Promise.allSettled(lanes.map((lane) => runLane(env, lane, lanes, run)));
  const states = results.map((r) => (r.status === 'fulfilled' ? r.value : 'open'));
  const failed = results.find((r) => r.status === 'rejected');
  if (failed && lanes.length > 1) await restFailed(env, lanes, results.map((r) => r.status === 'rejected'));
  if (failed && states.every((state) => state === 'open' || state === 'busy' || state === 'idle')) throw failed.reason;
  return ORDER.find((state) => states.includes(state)) ?? 'idle';
}

/**
 * Claims must not wait for one key whose calls fail, as when a relay does not list it, while another
 * can send them. When no other key is left, the way to the chain is down and none of them is at
 * fault, so they all stay ready for when it is back.
 */
async function restFailed(env: Env, lanes: Lane[], failed: boolean[]): Promise<void> {
  const resting = new Set((await env.DB.prepare('SELECT address FROM relayer_lanes WHERE rest_until > ?1').bind(now()).all<{ address: string }>()).results.map((r) => r.address));
  const others = lanes.some((lane, i) => !failed[i] && !resting.has(lane.id));
  await Promise.all(lanes.filter((_lane, i) => failed[i]).map((lane) => rest(env, lane, others ? FAILED_SECONDS : 0)));
  if (!others) await env.DB.prepare('UPDATE relayer_lanes SET rest_until = 0').run();
}

/** Shared by the lanes of one invocation. */
interface Run {
  /** A lane has more to send than it may: the others stop pausing, so the next run starts soon. */
  hurry: boolean;
  /** Signatures left. */
  sends: number;
}

async function runLane(env: Env, lane: Lane, all: Lane[], run: Run): Promise<PumpState> {
  const holder = randomHex(16);
  const at = now();
  const lease = await env.DB.prepare(
    `INSERT INTO relayer_lanes (address, holder, expires_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (address) DO UPDATE SET holder = ?2, expires_at = ?3 WHERE expires_at < ?4`
  )
    .bind(lane.id, holder, at + LEASE_SECONDS, at)
    .run();
  if (lease.meta.changes !== 1) return 'busy';
  // A pass through the mixnet can outlast the lease, so it renews it while it runs. A pass that is
  // stopped part way stops renewing, and the others wait seconds for it, not minutes.
  const renew = setInterval(() => {
    void env.DB.prepare('UPDATE relayer_lanes SET expires_at = ?1 WHERE address = ?3 AND holder = ?2').bind(now() + LEASE_SECONDS, holder, lane.id).run().catch(() => undefined);
  }, (LEASE_SECONDS * 1000) / 3);
  try {
    let sends = SENDS_PER_KEY;
    let moved = false;
    for (let round = 1; ; round++) {
      const pass = await runOnce(env, lane, all, holder, sends, run);
      sends -= pass.sent;
      moved ||= pass.moved;
      if (pass.state === 'idle') return 'idle';
      if (pass.state === 'more') {
        if (sends > 0 && run.sends > 0) continue;
        run.hurry = true;
        return 'more';
      }
      if (round >= ROUNDS_PER_CALL || run.hurry) return moved ? 'moved' : 'open';
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  } finally {
    clearInterval(renew);
    await env.DB.prepare('UPDATE relayer_lanes SET holder = NULL, expires_at = 0 WHERE address = ?2 AND holder = ?1').bind(holder, lane.id).run();
  }
}

/** One look at the chain and one batch of new transactions, for one lane. */
async function runOnce(env: Env, lane: Lane, all: Lane[], holder: string, sends: number, run: Run): Promise<{ state: 'idle' | 'more' | 'open'; sent: number; moved: boolean }> {
  const ids = JSON.stringify(all.map((l) => l.id));
  // The first key also looks after rows of no key, or of one no longer configured.
  const mine = '(relayer = ?1 OR (?2 = 1 AND (relayer IS NULL OR relayer NOT IN (SELECT value FROM json_each(?3)))))';
  const inFlight = (await env.DB.prepare(`SELECT * FROM operations WHERE status IN ('submitted','reconciling') AND ${mine} ORDER BY seq`).bind(lane.id, lane.first ? 1 : 0, ids).all<OperationRow>()).results;
  const resting = (await env.DB.prepare('SELECT rest_until FROM relayer_lanes WHERE address = ?1').bind(lane.id).first<{ rest_until: number }>())!.rest_until > now();
  const room = resting ? 0 : Math.max(0, Math.min(sends, run.sends, MAX_IN_FLIGHT - inFlight.length));
  run.sends -= room;
  const taken = room ? await take(env, lane, all, room) : [];
  run.sends += room - taken.length;
  let moved = false;
  if (inFlight.length || taken.length) {
    const client = relayerRpc(env);
    await assertDeploymentIdentity(env, client);
    const [settled, sent] = await Promise.allSettled([reconcile(env, client, lane, holder, inFlight), submit(env, client, lane, holder, taken, inFlight)]);
    if (settled.status === 'rejected') throw settled.reason;
    if (sent.status === 'rejected') throw sent.reason;
    moved = settled.value || sent.value;
  }
  // What is left for this lane: its own transactions, and anything it could send.
  const left = (await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM operations WHERE status IN ('submitted','reconciling') AND ${mine}) AS waiting, EXISTS (SELECT 1 FROM operations o WHERE ${FREE}) AS free`
  )
    .bind(lane.id, lane.first ? 1 : 0, ids)
    .first<{ waiting: number; free: number }>())!;
  // Something that could go but did not, although nothing holds it up here, is looked at after a pause.
  const state = left.free && moved && left.waiting < MAX_IN_FLIGHT ? 'more' : left.free || left.waiting ? 'open' : 'idle';
  return { state, sent: taken.length, moved };
}

/** Below this a key is reported as low: enough for about a hundred claims at testnet gas prices. */
const LOW_BALANCE_WEI = 5_000_000_000_000_000n;
/** What one claim costs until some have been paid for: 330,000 gas at the lowest price accepted. */
const TYPICAL_CLAIM_WEI = 33_000_000_000_000n;

/**
 * Gas for the operator to look after: each key's balance, the shared budget and roughly how many
 * claims they still pay for, plus whether each relay answers and knows every key.
 */
export async function relayerFunds(env: Env, client: PublicClient) {
  const lanes = relayerLanes(env);
  const [balances, sums, counts, relays] = await Promise.all([
    read(Promise.all(lanes.map((lane) => client.getBalance({ address: lane.account.address })))),
    env.DB.prepare(
      `SELECT TOTAL(CAST(spent_wei AS REAL)) AS spent, TOTAL(CAST(reserved_wei AS REAL)) AS reserved,
              AVG(CASE WHEN kind = 'redeem' AND status = 'confirmed' AND spent_wei <> '0' THEN CAST(spent_wei AS REAL) END) AS claim FROM operations`
    ).first<{ spent: number; reserved: number; claim: number | null }>(),
    env.DB.prepare(`SELECT relayer, COUNT(*) AS n FROM operations WHERE status IN ('submitted','reconciling') GROUP BY relayer`).all<{ relayer: string | null; n: number }>(),
    relayerRoute(env) === 'mixnet' ? Promise.all(relayUrls(env).map((url) => relayHealth(url, lanes))) : []
  ]);
  const wei = (value: number | null | undefined) => BigInt(Math.ceil(value ?? 0));
  const budget = BigInt(env.RELAYER_MAX_GAS_BUDGET_WEI || '0');
  const committed = wei(sums?.spent) + wei(sums?.reserved);
  const remaining = budget > committed ? budget - committed : 0n;
  const funded = balances.reduce((a, b) => a + b, 0n);
  const claimWei = wei(sums?.claim) || TYPICAL_CLAIM_WEI;
  return {
    relayers: lanes.map((lane, i) => ({
      address: lane.account.address,
      balanceWei: balances[i]!.toString(),
      low: balances[i]! < LOW_BALANCE_WEI,
      inFlight: counts.results.filter((r) => r.relayer === lane.id || (lane.first && r.relayer === null)).reduce((n, r) => n + r.n, 0)
    })),
    budget: { totalWei: budget.toString(), spentWei: wei(sums?.spent).toString(), reservedWei: wei(sums?.reserved).toString(), remainingWei: remaining.toString(), low: remaining < LOW_BALANCE_WEI },
    /** An estimate, from what claims have cost so far. */
    claimsLeft: Number((remaining < funded ? remaining : funded) / claimWei),
    route: relayerRoute(env),
    relays
  };
}

/** Asks a relay who it is. This carries no call to the chain and says nothing about any member. */
async function relayHealth(url: string, lanes: Lane[]) {
  const { host, origin } = new URL(url);
  try {
    const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(8_000) });
    const health = (await response.json()) as { relayers?: string[] };
    const known = new Set((health.relayers ?? []).map((a) => a.toLowerCase()));
    return { host, ok: response.ok, unlisted: lanes.filter((lane) => !known.has(lane.id)).map((lane) => lane.account.address) };
  } catch {
    return { host, ok: false, unlisted: [] };
  }
}

export const relayerAddresses = (env: Env): Address[] => relayerLanes(env).map((lane) => lane.account.address);
export const issuerAddress = (env: Env): Address | null =>
  env.ISSUER_SIGNING_KEY ? accountOf(env.ISSUER_SIGNING_KEY).address : null;
