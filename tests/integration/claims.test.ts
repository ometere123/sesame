// Many members of one group claiming at once, several relayer keys, and two relays, against the real
// Worker and contracts. The relays are stand-ins: they show when the Worker turns to the other one,
// not how traffic is routed.
import { convertV4MiniflareOptions } from 'miniflare';
import { parseEther, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actionGateAbi } from '../../packages/contracts/generated/index.ts';
import { buildGroup, commitmentOf, newHolderSecret, proveMembership } from '../../packages/proofs/src/index.ts';
import { actionIdFor, CHAIN_ID, redeemMessage, redeemScope } from '../../packages/types/src/index.ts';
import { ARTIFACTS } from './support/chain.ts';
import { APP, hex, relayStub, sha256, startStack, type Stack } from './support/stack.ts';

const secondKey = generatePrivateKey();
const relayToken = hex(32);
const [relayA, relayB] = [relayStub(relayToken), relayStub(relayToken)];
let stack: Stack;
let first: string;
const second = privateKeyToAccount(secondKey).address.toLowerCase();
const secrets = Array.from({ length: 10 }, () => newHolderSecret());
const group = buildGroup(secrets.map(commitmentOf));
const deadline = Math.floor(Date.now() / 1000) + 86_400;

const evm = (method: string, params: unknown[] = []) => stack.chain.publicClient.request({ method: method as never, params: params as never });
const fund = (address: string, amount: string) => evm('anvil_setBalance', [address, `0x${parseEther(amount).toString(16)}`]);
const admin = <T>(method: string, path: string, body?: unknown) => stack.call<T>(method, `/v1/issuer${path}`, { body, token: stack.adminToken });
const sql = async <T>(text: string, ...values: Array<string | number>) => (await (await stack.db()).prepare(text).bind(...values).all<T>()).results;

beforeAll(async () => {
  stack = await startStack(8958, {
    bindings: { RELAYER_PRIVATE_KEY_2: secondKey },
    chainReady: (url) => void (relayA.state.chainUrl = relayB.state.chainUrl = url),
    outbound: { 'relay-a.saesame.test': relayA.answer, 'relay-b.saesame.test': relayB.answer }
  });
  first = privateKeyToAccount(stack.relayerKey).address.toLowerCase();
  await fund(second, '5');
});
afterAll(async () => stack?.stop());

async function newGate(name: string, capacity = 100): Promise<Hex> {
  const created = await admin<{ gateId: Hex }>('POST', '/gates', {
    name, title: name, audiences: [APP], issuerStatement: 'Fictional members.', resources: [],
    actions: [{ name: 'ticket', title: 'Ticket', deadline, capacity }], members: secrets.map((s) => commitmentOf(s).toString())
  });
  expect(created.status).toBe(202);
  await stack.drain();
  return created.data.gateId;
}

const actionId = actionIdFor('ticket');
interface Prepared {
  body: Record<string, unknown>;
  token: string;
}
async function prepare(gateId: Hex, secret: Uint8Array): Promise<Prepared> {
  const ticketCommitment = `0x${hex(32)}` as Hex;
  const token = hex(32);
  const context = { chainId: CHAIN_ID, actionGate: stack.chain.actionGate, gateId, actionId, epoch: 1, root: group.root, ticketCommitment, deadline };
  const proof = await proveMembership({ secret, group, scope: redeemScope(context), message: redeemMessage(context), artifacts: ARTIFACTS });
  return { token, body: { gateId, actionId, epoch: 1, nullifier: proof.nullifier, ticketCommitment, points: proof.points, statusHash: sha256(token) } };
}
const prepareAll = async (gateId: Hex, count: number) => {
  const claims: Prepared[] = [];
  for (const secret of secrets.slice(0, count)) claims.push(await prepare(gateId, secret));
  return claims;
};
async function submit(claim: Prepared): Promise<string> {
  const answer = await stack.call<{ operationId: string }>('POST', '/v1/redemptions', { body: claim.body });
  expect([answer.status, answer.code]).toEqual([202, undefined]);
  return answer.data.operationId;
}
interface View {
  status: string;
  stage: string;
  reason?: string;
  txHash?: string;
}
const view = async (id: string, claim: Prepared) => (await stack.call<View>('GET', `/v1/redemptions/${id}`, { token: claim.token })).data;
const redeemed = async (gateId: Hex) => (await stack.chain.publicClient.readContract({ address: stack.chain.actionGate, abi: actionGateAbi, functionName: 'getAction', args: [gateId, actionId] })).redeemed;

interface Row {
  id: string;
  kind: string;
  status: string;
  relayer: string | null;
  tx_nonce: number | null;
  tx_hash: string | null;
}
const rows = (gateId: Hex) => sql<Row>('SELECT id, kind, status, relayer, tx_nonce, tx_hash FROM operations WHERE gate_id = ?1 ORDER BY seq', gateId);
const kick = async () => {
  await sql(`UPDATE job_runs SET last_started = 0, lease_until = 0 WHERE name = 'reconcile'`);
  return stack.call('POST', '/v1/internal/jobs/reconcile', { token: stack.schedulerToken });
};
/** Runs the relayer until the operations of one gate look as described. */
async function until(gateId: Hex, done: (rows: Row[]) => boolean): Promise<Row[]> {
  for (let i = 0; i < 100; i++) {
    const now = await rows(gateId);
    if (done(now)) return now;
    void kick();
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`never reached: ${JSON.stringify(await rows(gateId))}`);
}
/** Holds every transaction in the mempool while `work` runs. */
async function withoutBlocks(work: () => Promise<void>): Promise<void> {
  await evm('evm_setAutomine', [false]);
  try {
    await work();
  } finally {
    await evm('evm_setAutomine', [true]);
    await evm('anvil_mine', ['0x1']);
  }
}
const sentRows = (all: Row[]) => all.filter((r) => r.kind === 'redeem' && r.status !== 'queued');

describe('claims in one group', () => {
  it('are all on their way together, over both keys, each once', async () => {
    const gateId = await newGate('together');
    const claims = await prepareAll(gateId, 10);
    let ids: string[] = [];
    await withoutBlocks(async () => {
      ids = await Promise.all(claims.map(submit));
      const all = sentRows(await until(gateId, (now) => sentRows(now).length === 10));
      // Every nonce once per key.
      expect(new Set(all.map((r) => `${r.relayer}:${r.tx_nonce}`)).size).toBe(10);
      for (const relayer of new Set(all.map((r) => r.relayer))) {
        const nonces = all.filter((r) => r.relayer === relayer).map((r) => r.tx_nonce!).sort((a, b) => a - b);
        expect(nonces.at(-1)! - nonces[0]!).toBe(nonces.length - 1);
      }
      expect((await view(ids[0]!, claims[0]!)).stage).toBe('sent');
    });
    await stack.drain();
    for (const [i, id] of ids.entries()) expect(await view(id, claims[i]!)).toMatchObject({ status: 'confirmed', stage: 'final' });
    expect(await redeemed(gateId)).toBe(10);
    // The same request again is the same claim, and a new ticket for the same credential is refused.
    expect(await stack.call('POST', '/v1/redemptions', { body: claims[0]!.body })).toMatchObject({ status: 200 });
    expect((await stack.call('POST', '/v1/redemptions', { body: (await prepare(gateId, secrets[0]!)).body })).code).toBe('NULLIFIER_USED');
    expect(await redeemed(gateId)).toBe(10);
  });

  it('uses both keys when there is more than one key can send at once', async () => {
    const gateId = await newGate('both-keys');
    const claims = await prepareAll(gateId, 10);
    await withoutBlocks(async () => {
      await sql(`UPDATE relayer_lanes SET holder = 'test', expires_at = 9999999999`);
      await Promise.all(claims.map(submit));
      await sql(`UPDATE relayer_lanes SET holder = NULL, expires_at = 0`);
      const all = sentRows(await until(gateId, (now) => sentRows(now).length === 10));
      expect(new Set(all.map((r) => r.relayer))).toEqual(new Set([first, second]));
    });
    await stack.drain();
    expect(await redeemed(gateId)).toBe(10);
  });

  it('shows a claim that is in a block but not final yet', async () => {
    const gateId = await newGate('stages');
    const [claim] = await prepareAll(gateId, 1);
    const id = await submit(claim!);
    await until(gateId, (now) => sentRows(now).length === 1);
    // One block holds it; finality is two blocks further on.
    for (let i = 0; i < 50 && (await view(id, claim!)).stage !== 'on-chain'; i++) {
      void kick();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(await view(id, claim!)).toMatchObject({ status: 'submitted', stage: 'on-chain' });
    await stack.drain();
    expect((await view(id, claim!)).stage).toBe('final');
  });

  it('gives out no more tickets than the action has', async () => {
    const gateId = await newGate('scarce', 2);
    const claims = await prepareAll(gateId, 4);
    let ids: string[] = [];
    await withoutBlocks(async () => {
      ids = await Promise.all(claims.map(submit));
      // All four pass their simulation, because none is in a block yet.
      await until(gateId, (now) => sentRows(now).length === 4);
    });
    await stack.drain();
    const outcomes = await Promise.all(ids.map((id, i) => view(id, claims[i]!)));
    expect(outcomes.filter((o) => o.status === 'confirmed')).toHaveLength(2);
    expect(outcomes.filter((o) => o.status === 'rejected').map((o) => o.reason)).toEqual(['CAPACITY_REACHED', 'CAPACITY_REACHED']);
    expect(await redeemed(gateId)).toBe(2);
  });
});

describe('changes to the group keep their place', () => {
  it('a removal waits for the claims before it, and the claims after it wait for the removal', async () => {
    const gateId = await newGate('ordered-removal');
    const claims = await prepareAll(gateId, 4);
    let ids: string[] = [];
    await withoutBlocks(async () => {
      ids = await Promise.all(claims.slice(0, 2).map(submit));
      expect((await admin('POST', '/revocations', { gateId, commitments: [commitmentOf(secrets[9]!).toString()] })).status).toBe(202);
      ids.push(...(await Promise.all(claims.slice(2).map(submit))));
      const now = await until(gateId, (all) => sentRows(all).length === 2);
      for (let i = 0; i < 5; i++) await kick();
      expect((await rows(gateId)).slice(2).map((r) => [r.kind, r.status])).toEqual([
        ['redeem', 'submitted'], ['redeem', 'submitted'], ['advance_root', 'queued'], ['redeem', 'queued'], ['redeem', 'queued']
      ].map(([kind, status], i) => [kind, i < 2 ? now.slice(2)[i]!.status : status]));
    });
    await stack.drain();
    const outcomes = await Promise.all(ids.map((id, i) => view(id, claims[i]!)));
    expect(outcomes.map((o) => o.status)).toEqual(['confirmed', 'confirmed', 'rejected', 'rejected']);
    // Their proofs were made for the group before the removal.
    expect(outcomes.slice(2).map((o) => o.reason)).toEqual(['STALE_ROOT', 'STALE_ROOT']);
    expect(await redeemed(gateId)).toBe(2);
  });

  it('a pause keeps its place too', async () => {
    const gateId = await newGate('ordered-pause');
    const claims = await prepareAll(gateId, 2);
    let ids: string[] = [];
    await withoutBlocks(async () => {
      ids = [await submit(claims[0]!)];
      expect((await admin('POST', '/pause', { gateId, paused: true })).status).toBe(202);
      ids.push(await submit(claims[1]!));
      await until(gateId, (all) => sentRows(all).length === 1);
      for (let i = 0; i < 5; i++) await kick();
      expect((await rows(gateId)).slice(-2).map((r) => r.status)).toEqual(['queued', 'queued']);
    });
    await stack.drain();
    expect((await view(ids[0]!, claims[0]!)).status).toBe('confirmed');
    expect(await view(ids[1]!, claims[1]!)).toMatchObject({ status: 'rejected', reason: 'GATE_PAUSED' });
  });
});

describe('recovery', () => {
  it('sends the stored transactions again, unchanged, when none of a batch arrived', async () => {
    const gateId = await newGate('lost-batch');
    const claims = await prepareAll(gateId, 3);
    stack.rpcProxy.swallowed.add('eth_sendRawTransaction');
    await Promise.all(claims.map(submit));
    const stored = sentRows(await until(gateId, (all) => sentRows(all).length === 3)).map((r) => r.tx_hash);
    expect(await redeemed(gateId)).toBe(0);
    stack.rpcProxy.swallowed.clear();
    await stack.drain();
    const final = (await rows(gateId)).filter((r) => r.kind === 'redeem');
    expect(final.map((r) => r.status)).toEqual(['confirmed', 'confirmed', 'confirmed']);
    expect(final.map((r) => r.tx_hash)).toEqual(stored);
  });

  it('records nothing once another worker has taken its lane', async () => {
    const gateId = await newGate('lost-lease');
    const [claim] = await prepareAll(gateId, 1);
    let taken = false;
    // Between simulating and recording, both lanes change hands.
    stack.rpcProxy.taps.push(async (body) => {
      if (taken || !body.includes('eth_estimateGas')) return;
      taken = true;
      await sql(`UPDATE relayer_lanes SET holder = 'another worker', expires_at = 9999999999`);
    });
    const id = await submit(claim!);
    for (let i = 0; i < 100 && !taken; i++) {
      void kick();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(taken).toBe(true);
    expect((await rows(gateId)).at(-1)).toMatchObject({ status: 'queued', tx_nonce: null, tx_hash: null });
    // Its lease is not released by the worker that lost it.
    expect((await sql<{ holder: string }>('SELECT holder FROM relayer_lanes'))[0]!.holder).toBe('another worker');
    stack.rpcProxy.taps.length = 0;
    await sql('UPDATE relayer_lanes SET holder = NULL, expires_at = 0');
    await stack.drain();
    expect((await view(id, claim!)).status).toBe('confirmed');
    expect(await redeemed(gateId)).toBe(1);
  });

  it('goes on within seconds after a pass that was cut off', async () => {
    const gateId = await newGate('cut-off');
    const [claim] = await prepareAll(gateId, 1);
    // A real pass takes both keys; its lease is then left behind as if it had been stopped there.
    let lease = 0;
    stack.rpcProxy.taps.push(async (body) => {
      if (lease || !body.includes('eth_estimateGas')) return;
      const [lane] = await sql<{ expires_at: number }>('SELECT MAX(expires_at) AS expires_at FROM relayer_lanes');
      lease = lane!.expires_at - Math.floor(Date.now() / 1000);
      await sql(`UPDATE relayer_lanes SET holder = 'stopped', expires_at = ?1`, lane!.expires_at);
    });
    const id = await submit(claim!);
    for (let i = 0; i < 100 && !lease; i++) {
      void kick();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    stack.rpcProxy.taps.length = 0;
    expect(lease).toBeGreaterThan(0);
    expect(lease).toBeLessThanOrEqual(15);
    await stack.drain();
    expect((await view(id, claim!)).status).toBe('confirmed');
    expect(await redeemed(gateId)).toBe(1);
  }, 60_000);

  it('the keys cannot spend more than their one budget between them', async () => {
    const gateId = await newGate('budget');
    const claims = await prepareAll(gateId, 6);
    const budget = 10n ** 18n;
    const committed = async () => (await sql<{ wei: number }>(`SELECT TOTAL(CAST(COALESCE(spent_wei,'0') AS REAL) + CAST(COALESCE(reserved_wei,'0') AS REAL)) AS wei FROM operations`))[0]!.wei;
    // Leaves room for about three claims at this chain's gas price.
    const before = await committed();
    const gasPrice = await stack.chain.publicClient.getGasPrice();
    const room = 3.5 * 1.2 * 330_000 * Number(gasPrice > 100_000_000n ? gasPrice : 100_000_000n);
    const [filler] = await sql<{ id: string; spent_wei: string }>(`SELECT id, spent_wei FROM operations WHERE spent_wei IS NOT NULL LIMIT 1`);
    await sql('UPDATE operations SET spent_wei = ?2 WHERE id = ?1', filler!.id, BigInt(Math.floor(Number(budget) - before - room + Number(filler!.spent_wei))).toString());
    try {
      let most = 0;
      await withoutBlocks(async () => {
        await Promise.all(claims.map(submit));
        await until(gateId, (all) => all.filter((r) => r.kind === 'redeem').every((r) => r.status !== 'queued'));
        most = await committed();
      });
      expect(most).toBeLessThanOrEqual(Number(budget));
      await stack.drain();
      const all = await sql<{ status: string; reason: string | null }>(`SELECT status, reason FROM operations WHERE gate_id = ?1 AND kind = 'redeem'`, gateId);
      const refused = all.filter((r) => r.status === 'rejected');
      expect(refused.length).toBeGreaterThan(0);
      expect(refused.length).toBeLessThan(6);
      expect(refused.every((r) => r.reason === 'BUDGET_EXHAUSTED')).toBe(true);
    } finally {
      await sql('UPDATE operations SET spent_wei = ?2 WHERE id = ?1', filler!.id, filler!.spent_wei);
    }
  });

  it('leaves a key without gas alone and says so, while the other one works', async () => {
    const gateId = await newGate('unfunded');
    const claims = await prepareAll(gateId, 3);
    await fund(first, '0');
    try {
      await Promise.all(claims.map(submit));
      await stack.drain();
      const all = (await rows(gateId)).filter((r) => r.kind === 'redeem');
      expect(all.map((r) => [r.status, r.relayer])).toEqual(Array.from({ length: 3 }, () => ['confirmed', second]));
      const funds = (await admin<{ relayers: Array<{ address: string; low: boolean; balanceWei: string }>; budget: { low: boolean; remainingWei: string }; claimsLeft: number }>('GET', '/relayers')).data;
      expect(funds.relayers.map((r) => [r.address.toLowerCase(), r.low])).toEqual([[first, true], [second, false]]);
      expect(funds.relayers[0]!.balanceWei).toBe('0');
      expect(funds.claimsLeft).toBeGreaterThan(0);
    } finally {
      await fund(first, '5');
      await sql('UPDATE relayer_lanes SET rest_until = 0');
    }
  });

  it('finishes what was sent before there were lanes', async () => {
    const gateId = await newGate('old-rows');
    const [claim] = await prepareAll(gateId, 1);
    await withoutBlocks(async () => {
      await sql(`UPDATE relayer_lanes SET holder = 'test', expires_at = 9999999999 WHERE address = ?1`, second);
      await submit(claim!);
      await until(gateId, (all) => sentRows(all).length === 1);
      // As the previous release left them: no key named. They were all sent by the first.
      await sql('UPDATE operations SET relayer = NULL WHERE gate_id = ?1', gateId);
    });
    await sql('UPDATE relayer_lanes SET holder = NULL, expires_at = 0');
    await stack.drain();
    expect((await rows(gateId)).at(-1)).toMatchObject({ status: 'confirmed', relayer: null });
    expect(await redeemed(gateId)).toBe(1);
  });

  it('finishes what a key had sent before it was taken out of the configuration', async () => {
    const gateId = await newGate('retired-key');
    const [claim] = await prepareAll(gateId, 1);
    await withoutBlocks(async () => {
      await sql(`UPDATE relayer_lanes SET holder = 'test', expires_at = 9999999999 WHERE address = ?1`, first);
      await submit(claim!);
      await until(gateId, (all) => sentRows(all).length === 1);
      expect((await rows(gateId)).at(-1)!.relayer).toBe(second);
    });
    const { RELAYER_PRIVATE_KEY_2: _retired, ...bindings } = stack.options.bindings;
    await stack.mf.setOptions(convertV4MiniflareOptions({ ...stack.options, bindings }));
    await sql('UPDATE relayer_lanes SET holder = NULL, expires_at = 0');
    await stack.drain();
    expect((await rows(gateId)).at(-1)).toMatchObject({ status: 'confirmed', relayer: second });
    await stack.mf.setOptions(convertV4MiniflareOptions(stack.options));
  });
});

describe('two relays', () => {
  const direct = ['eth_sendRawTransaction', 'eth_estimateGas', 'eth_getTransactionReceipt', 'eth_getTransactionCount'];
  let gateId: Hex;
  let claims: Prepared[];

  beforeAll(async () => {
    gateId = await newGate('relays');
    claims = await prepareAll(gateId, 4);
    await stack.mf.setOptions(
      convertV4MiniflareOptions({
        ...stack.options,
        bindings: { ...stack.options.bindings, RELAYER_RPC_ROUTE: 'mixnet', RELAY_URL: 'https://relay-a.saesame.test/rpc, https://relay-b.saesame.test/rpc', RELAY_TOKEN: relayToken }
      })
    );
    stack.rpcProxy.seen.length = 0;
  });

  it('turns to the second when the first has no tunnel, and stays there', async () => {
    relayA.state.down = true;
    await submit(claims[0]!);
    await stack.drain();
    expect((await rows(gateId)).at(-1)!.status).toBe('confirmed');
    expect(relayB.state.calls.join()).toContain('eth_sendRawTransaction');
    const tried = relayA.state.calls.length;
    expect(tried).toBeGreaterThan(0);
    relayB.state.calls.length = 0;
    await submit(claims[1]!);
    await stack.drain();
    expect((await rows(gateId)).at(-1)!.status).toBe('confirmed');
    // The one that worked is asked first from then on.
    expect(relayA.state.calls.length).toBe(tried);
  });

  it('lets the other key send when the relays do not list one of them', async () => {
    relayA.state.down = false;
    relayA.state.refuses = relayB.state.refuses = second.slice(2);
    const id = await submit(claims[3]!);
    await stack.drain();
    expect((await rows(gateId)).at(-1)).toMatchObject({ id, status: 'confirmed', relayer: first });
    relayA.state.refuses = relayB.state.refuses = '';
    await sql('UPDATE relayer_lanes SET rest_until = 0');
  });

  it('waits, and never goes around them, when both are down', async () => {
    relayA.state.down = relayB.state.down = true;
    const id = await submit(claims[2]!);
    for (let i = 0; i < 20; i++) {
      await kick();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect((await view(id, claims[2]!)).stage).toBe('waiting');
    expect(stack.rpcProxy.seen.filter((method) => direct.includes(method))).toEqual([]);
    relayA.state.down = false;
    await stack.drain();
    expect((await view(id, claims[2]!)).stage).toBe('final');
    expect(stack.rpcProxy.seen.filter((method) => direct.includes(method))).toEqual([]);
  });

  it('refuses to start with a relay address that is not https', async () => {
    await stack.mf.setOptions(convertV4MiniflareOptions({ ...stack.options, bindings: { ...stack.options.bindings, RELAYER_RPC_ROUTE: 'mixnet', RELAY_URL: 'https://relay-a.saesame.test/rpc,http://relay-b.saesame.test/rpc', RELAY_TOKEN: relayToken } }));
    expect((await admin('GET', '/relayers')).code).toBe('NOT_CONFIGURED');
  });
});
