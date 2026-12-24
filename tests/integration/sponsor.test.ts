// A gas sponsor in front of the relayer, against the real Worker and contracts. The relay is the real
// one's handler and policy; the sponsor and the Nym tunnel behind it are stand-ins.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { keccak256, parseTransaction, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SaesameClient } from '../../packages/sdk/src/index.ts';
import { card, group, people } from './support/people.ts';
import { hex, sha256, startStack, type Stack } from './support/stack.ts';

const token = hex(32);
const cards = Array.from({ length: 9 }, card);
/** What the stand-in sponsor does with a transaction it is given. */
let mode: 'pays' | 'declines' | 'refuses' | 'swallows' | 'silent' = 'pays';
const asked: string[] = [];
const given: Hex[] = [];
const toNode: Array<{ method: string; params?: unknown[] }> = [];
let chainUrl = '';
let stack: Stack;
let member: SaesameClient;
let gateId: Hex;
let actionId: Hex;
let address = '';
let stopRelay = () => {};

const node = async (body: string) => (await fetch(chainUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).text();
async function sponsor(body: string): Promise<string> {
  const { id, method, params } = JSON.parse(body) as { id: number; method: string; params: [never] };
  asked.push(method);
  if (mode === 'silent') throw new Error('TIMEOUT');
  if (method === 'pm_isSponsorable') return JSON.stringify({ jsonrpc: '2.0', id, result: { sponsorable: mode !== 'declines', sponsorName: 'Stand-in' } });
  given.push(params[0]);
  if (mode === 'refuses') return JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'policy is out of funds' } });
  return mode === 'swallows' ? JSON.stringify({ jsonrpc: '2.0', id, result: keccak256(params[0]) }) : node(body);
}

beforeAll(async () => {
  stack = await startStack(8970, {
    chainArgs: ['--slots-in-an-epoch', '1', '--gas-price', '0', '--base-fee', '0'],
    chainReady: (url) => void (chainUrl = url),
    outbound: {
      'relay.saesame.test': async (request) =>
        fetch(`${relayUrl}/rpc`, { method: 'POST', headers: { authorization: request.headers.get('authorization') ?? '', 'content-type': 'application/json' }, body: await request.text() })
    },
    bindings: { RELAYER_RPC_ROUTE: 'mixnet', RELAY_URL: 'https://relay.saesame.test/rpc', RELAY_TOKEN: token, GAS_SPONSOR: 'megafuel' }
  });
  address = privateKeyToAccount(stack.relayerKey).address;
  // The relay reads whom it serves when it is loaded.
  process.env.RELAYERS = address;
  const { CONTRACTS } = await import('../../relay/src/config.ts');
  Object.assign(CONTRACTS, { registry: stack.chain.registry, actionGate: stack.chain.actionGate, verifier: stack.chain.verifier });
  const { createHandler } = await import('../../relay/src/handler.ts');
  const server = createServer(
    createHandler({
      tokenSha256: sha256(token),
      send: async (body, toSponsor) => {
        if (toSponsor) return sponsor(body);
        toNode.push(...[JSON.parse(body) as { method: string }].flat());
        return node(body);
      }
    })
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  relayUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stopRelay = () => void server.close();
  const who = people(stack);
  member = await who.member();
  gateId = (await (await who.organiser()).createGate(group('fuel', { members: cards.map((c) => c.commitment), actions: [{ name: 'fuel-seat', title: 'Seat', deadline: Math.floor(Date.now() / 1000) + 86_400, capacity: 50 }] }))).gateId;
  await stack.drain();
  actionId = (await member.getPolicy(gateId)).actions[0]!.id;
});
let relayUrl = '';
afterAll(async () => {
  stopRelay();
  await stack?.stop();
});

const claim = async (n: number) => member.submitClaim(await member.prepareClaim({ gateId, actionId, secret: cards[n]!.secret }));
interface Row { status: string; tx_hash: Hex; sponsored_hash: Hex | null; spent_wei: string | null; reserved_wei: string | null; raw_tx: Hex | null; tx_nonce: number }
const rowOf = async (id: string) => (await (await stack.db()).prepare('SELECT * FROM operations WHERE id = ?1').bind(id).first<Row>())!;
/** Runs the relayer until the operation looks like this. The queue may be at work on it too. */
async function until(id: string, right: (row: Row) => boolean): Promise<Row> {
  for (let i = 0; i < 100; i++) {
    const row = await rowOf(id);
    if (right(row)) return row;
    await stack.runJob('reconcile');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(JSON.stringify(await rowOf(id)));
}
const willing = async () => (await stack.db()).prepare('UPDATE relayer_lanes SET unsponsored_until = 0').run();
const ownSends = () => toNode.filter((r) => r.method === 'eth_sendRawTransaction').length;
const price = (raw: Hex) => parseTransaction(raw).gasPrice ?? 0n;

describe('a gas sponsor', () => {
  it('gets nothing of a group and its action, which go out together', () => {
    expect(asked).toEqual([]);
  });

  it('pays for a claim that is alone, which then costs the relayer nothing', async () => {
    const before = [ownSends(), await stack.chain.publicClient.getBalance({ address: address as Hex })];
    const { operationId } = await claim(0);
    await stack.drain();
    const row = await rowOf(operationId);
    expect(row).toMatchObject({ status: 'confirmed', spent_wei: '0', reserved_wei: null });
    expect(row.tx_hash).toBe(row.sponsored_hash);
    expect(price(given[0]!)).toBe(0n);
    expect([ownSends(), await stack.chain.publicClient.getBalance({ address: address as Hex })]).toEqual(before);
  });

  it.each(['declines', 'silent'] as const)('is not needed when it %s', async (how) => {
    mode = how;
    const before = given.length;
    const { operationId } = await claim(how === 'declines' ? 1 : 2);
    await stack.drain();
    expect(await rowOf(operationId)).toMatchObject({ status: 'confirmed', sponsored_hash: null });
    expect(given).toHaveLength(before);
    expect(BigInt((await rowOf(operationId)).spent_wei!)).toBeGreaterThan(0n);
  });

  it('is replaced at once, under the same nonce, when it refuses the transaction', async () => {
    mode = 'refuses';
    const { operationId } = await claim(3);
    await stack.drain();
    const row = await rowOf(operationId);
    expect(row.status).toBe('confirmed');
    expect(row.tx_hash).not.toBe(row.sponsored_hash);
    expect(row.tx_nonce).toBe(parseTransaction(given.at(-1)!).nonce);
    expect(BigInt(row.spent_wei!)).toBeGreaterThan(0n);
    // And left alone for a while.
    const count = asked.length;
    await claim(4);
    await stack.drain();
    expect(asked).toHaveLength(count);
  });

  it('has a limited time, and whichever of the two transactions lands counts, once', async () => {
    mode = 'swallows';
    await willing();
    const { operationId } = await claim(5);
    const waiting = await until(operationId, (row) => row.tx_hash !== null);
    expect(waiting.tx_hash).toBe(waiting.sponsored_hash);
    // Nothing is paid twice: the money for a replacement was set aside from the start.
    expect(BigInt(waiting.reserved_wei!)).toBeGreaterThan(0n);

    // Its time is up. The sponsor's transaction then lands before the replacement does.
    await (await stack.db()).prepare('UPDATE operations SET sponsored_until = 0 WHERE id = ?1').bind(operationId).run();
    await stack.chain.publicClient.request({ method: 'evm_setAutomine' as never, params: [false] as never });
    const replaced = await until(operationId, (row) => row.tx_hash !== row.sponsored_hash);
    expect(replaced.tx_hash).not.toBe(replaced.sponsored_hash);
    expect(price(replaced.raw_tx!)).toBeGreaterThan(0n);
    await stack.chain.publicClient.request({ method: 'anvil_dropTransaction' as never, params: [replaced.tx_hash] as never });
    await stack.chain.publicClient.sendRawTransaction({ serializedTransaction: given.at(-1)! });
    await stack.chain.publicClient.request({ method: 'evm_setAutomine' as never, params: [true] as never });
    await stack.drain();
    const row = await rowOf(operationId);
    expect(row).toMatchObject({ status: 'confirmed', tx_hash: replaced.sponsored_hash, spent_wei: '0' });
    expect((await member.readAction(gateId, actionId)).redeemed).toBe(6);
  });

  it('is not asked when several are waiting, nor without the relays', async () => {
    mode = 'pays';
    await willing();
    const count = asked.length;
    const together = await Promise.all([6, 7].map(async (n) => member.prepareClaim({ gateId, actionId, secret: cards[n]!.secret })));
    // Both are in the outbox before anything is sent.
    const db = await stack.db();
    await db.prepare('UPDATE relayer_lanes SET rest_until = ?1').bind(Math.floor(Date.now() / 1000) + 600).run();
    const ids = await Promise.all(together.map(async (c) => (await member.submitClaim(c)).operationId));
    await db.prepare('UPDATE relayer_lanes SET rest_until = 0').run();
    await stack.drain();
    for (const id of ids) expect(await rowOf(id)).toMatchObject({ status: 'confirmed', sponsored_hash: null });
    expect(asked).toHaveLength(count);
    const { convertV4MiniflareOptions } = await import('miniflare');
    await stack.mf.setOptions(convertV4MiniflareOptions({ ...stack.options, bindings: { ...stack.options.bindings, RELAYER_RPC_ROUTE: 'direct' } }));
    await claim(8);
    await stack.drain();
    expect(asked).toHaveLength(count);
  });
});
