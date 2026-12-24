// The relay's gate and its tunnel supervision, with a stand-in for the Nym thread. Routing itself
// is proven against the deployed relay, not here.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { encodeFunctionData, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CONTRACTS, RELAYERS } from '../src/config.ts';
import { createHandler } from '../src/handler.ts';
import { allowed, createPolicy, forSponsor, isRelayerTransaction } from '../src/policy.ts';
import { createTunnel, type TunnelThread } from '../src/tunnel.ts';
import { createKeepWarm } from '../src/warm.ts';

const RELAYER = RELAYERS[0]!;
const TOKEN = 'a'.repeat(64);
const sent: string[] = [];
let fail = false;
let base = '';
const server = createServer(
  createHandler({
    tokenSha256: createHash('sha256').update(TOKEN).digest('hex'),
    send: async (body) => {
      if (fail) throw new Error('down');
      sent.push(body);
      return JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x61' });
    }
  })
);

const post = (body: unknown, token = TOKEN) =>
  fetch(`${base}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
const rpc = (method: string, params: unknown[] = []) => ({ jsonrpc: '2.0' as const, id: 1, method, params });

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

describe('relay', () => {
  const data = encodeFunctionData({ abi: [{ type: 'function', name: 'x', inputs: [], outputs: [], stateMutability: 'view' }], functionName: 'x' });

  it('refuses without the token and forwards nothing', async () => {
    expect((await post(rpc('eth_chainId'), 'b'.repeat(64))).status).toBe(401);
    expect((await fetch(`${base}/rpc`, { method: 'POST', body: '{}' })).status).toBe(401);
    expect(sent).toHaveLength(0);
  });

  it('forwards only what the relayer needs', async () => {
    expect((await post(rpc('eth_chainId'))).status).toBe(200);
    expect((await post(rpc('eth_call', [{ from: RELAYER, to: CONTRACTS.actionGate, data }, 'latest']))).status).toBe(200);
    for (const request of [
      rpc('eth_getLogs', [{}]),
      rpc('personal_sign', ['0x', RELAYER]),
      rpc('eth_call', [{ to: RELAYER, data }, 'latest']),
      rpc('eth_getBalance', [CONTRACTS.registry, 'latest']),
      rpc('eth_sendRawTransaction', ['0x1234']),
      rpc('__proto__')
    ]) {
      expect((await post(request)).status, request.method).toBe(403);
    }
    expect((await post({ ...rpc('eth_chainId'), extra: 1 })).status).toBe(400);
    expect(sent).toHaveLength(2);
  });

  it('forwards a batch only if every entry is allowed', async () => {
    const before = sent.length;
    expect((await post([rpc('eth_chainId'), rpc('eth_gasPrice')])).status).toBe(200);
    expect((await post([rpc('eth_chainId'), rpc('eth_getLogs', [{}])])).status).toBe(403);
    expect((await post([])).status).toBe(400);
    expect((await post(Array.from({ length: 9 }, () => rpc('eth_chainId')))).status).toBe(400);
    expect(sent).toHaveLength(before + 1);
  });

  it('accepts a broadcast only if the relayer signed it for a Saesame contract on testnet', async () => {
    // A stranger's key signs exactly what the relayer would: refused on the recovered sender.
    const stranger = privateKeyToAccount(generatePrivateKey());
    const raw = (await stranger.signTransaction({ chainId: 97, type: 'legacy', to: CONTRACTS.actionGate, gas: 100_000n, gasPrice: 100_000_000n, nonce: 0, value: 0n })) as Hex;
    expect(await isRelayerTransaction(raw)).toBe(false);
    expect(await allowed({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] })).toBe(false);
  });

  it('lists the same relayers as the website shows', () => {
    expect(JSON.parse(readFileSync(fileURLToPath(new URL('../../apps/web/src/lib/relayers.json', import.meta.url)), 'utf8'))).toEqual(RELAYERS);
  });

  it('carries for every listed relayer and for nobody else', async () => {
    const [first, second, stranger] = [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()].map((key) => privateKeyToAccount(key));
    const policy = createPolicy({ relayers: [first!.address, second!.address], contracts: CONTRACTS });
    const request = (method: string, params: unknown[]) => ({ jsonrpc: '2.0' as const, id: 1, method, params });
    for (const [account, expected] of [[first!, true], [second!, true], [stranger!, false]] as const) {
      const raw = await account.signTransaction({ chainId: 97, type: 'legacy', to: CONTRACTS.actionGate, gas: 100_000n, gasPrice: 100_000_000n, nonce: 0, value: 0n });
      expect(await policy.allowed(request('eth_sendRawTransaction', [raw]))).toBe(expected);
      expect(await policy.allowed(request('eth_getTransactionCount', [account.address, 'pending']))).toBe(expected);
      expect(await policy.allowed(request('eth_estimateGas', [{ from: account.address, to: CONTRACTS.actionGate, data: '0x' }]))).toBe(expected);
    }
    // A listed relayer still cannot move value, use another chain or call another contract.
    for (const change of [{ value: 1n }, { chainId: 56 }, { to: stranger!.address }]) {
      const raw = await first!.signTransaction({ chainId: 97, type: 'legacy', to: CONTRACTS.actionGate, gas: 100_000n, gasPrice: 100_000_000n, nonce: 0, value: 0n, ...change });
      expect(await policy.isRelayerTransaction(raw)).toBe(false);
    }
  });

  it('answers 502 and sends nothing another way when the tunnel fails', async () => {
    fail = true;
    const response = await post(rpc('eth_chainId'));
    expect(response.status).toBe(502);
    expect(await response.text()).toContain('Nothing was sent by any other route');
    fail = false;
  });
});

describe('tunnel supervision', () => {
  function fakeThreads(behaviour: Array<'answer' | 'error' | 'silent'>) {
    const made: Array<{ terminated: boolean }> = [];
    const spawn = (): TunnelThread => {
      const kind = behaviour[made.length] ?? 'answer';
      const state = { terminated: false };
      made.push(state);
      let listener: (reply: { n: number; text?: string; error?: string }) => void = () => {};
      return {
        postMessage: ({ n, body }) => {
          if (kind !== 'silent') queueMicrotask(() => listener(kind === 'answer' ? { n, text: `ok:${body}` } : { n, error: 'TUNNEL_UNAVAILABLE' }));
        },
        on: (event: string, handler: never) => {
          if (event === 'message') listener = handler;
        },
        terminate: () => void (state.terminated = true)
      };
    };
    return { made, spawn };
  }

  it('keeps one tunnel while it works', async () => {
    const { made, spawn } = fakeThreads([]);
    const send = createTunnel(spawn);
    expect(await send('a')).toBe('ok:a');
    expect(await send('b')).toBe('ok:b');
    expect(made).toHaveLength(1);
  });

  it('replaces a failed or silent tunnel and tries once more', async () => {
    for (const first of ['error', 'silent'] as const) {
      const { made, spawn } = fakeThreads([first]);
      expect(await createTunnel(spawn, { attemptMs: 20 })('a')).toBe('ok:a');
      expect(made.map((t) => t.terminated)).toEqual([true, false]);
    }
  });

  it('replaces a tunnel that sat idle instead of waiting for it to time out', async () => {
    const { made, spawn } = fakeThreads([]);
    const events: Array<Record<string, unknown>> = [];
    const send = createTunnel(spawn, { idleMs: 30, log: (event) => events.push(event) });
    await send('a');
    await send('b');
    expect(made).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await send('c')).toBe('ok:c');
    expect(made.map((t) => t.terminated)).toEqual([true, false]);
    expect(events).toMatchObject([{ event: 'tunnel_replaced', reason: 'idle' }]);
  });

  it('holds the tunnel open for a while after real work, then lets it go', async () => {
    vi.useFakeTimers();
    try {
      let pings = 0;
      const events: Array<Record<string, unknown>> = [];
      const hold = createKeepWarm(async () => void (pings += 1), { everyMs: 10, forMs: 30, log: (event) => events.push(event) });
      let firstDone = false;
      void hold().then(() => (firstDone = true));
      await vi.advanceTimersByTimeAsync(20);
      expect(pings).toBe(2);
      // Newer work takes the hold over, so the earlier request is released within one interval.
      const second = hold();
      await vi.advanceTimersByTimeAsync(10);
      expect(firstDone).toBe(true);
      await vi.advanceTimersByTimeAsync(20);
      await second;
      expect(pings).toBe(5);
      expect(events).toEqual([{ event: 'tunnel_held', pings: 3 }]);
      await vi.advanceTimersByTimeAsync(100);
      expect(pings).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after the second failure', async () => {
    const { made, spawn } = fakeThreads(['error', 'error']);
    await expect(createTunnel(spawn)('a')).rejects.toThrow('TUNNEL_UNAVAILABLE');
    expect(made).toHaveLength(2);
  });
});

describe('the gas sponsor', () => {
  const data = '0x12345678' as Hex;
  const key = generatePrivateKey();
  const account = privateKeyToAccount(key);
  const mine = createPolicy({ relayers: [account.address], contracts: CONTRACTS });
  const ask = (over = {}) => rpc('pm_isSponsorable', [{ from: account.address, to: CONTRACTS.actionGate, value: '0x0', data, gas: '0x5208', ...over }]);
  const sign = (gasPrice: bigint) => account.signTransaction({ chainId: 97, type: 'legacy', to: CONTRACTS.actionGate, data, gas: 500_000n, gasPrice, nonce: 1, value: 0n });

  it('is asked only about the relayer’s own calls to these contracts', async () => {
    expect(await mine.allowed(ask())).toBe(true);
    for (const over of [{ from: CONTRACTS.registry }, { to: account.address }, { value: '0x1' }, { extra: 1 }]) expect(await mine.allowed(ask(over))).toBe(false);
    expect(await mine.allowed(rpc('pm_createPolicy', [{}]))).toBe(false);
  });

  it('is given a transaction without a fee, and no other', async () => {
    expect(forSponsor(rpc('eth_sendRawTransaction', [await sign(0n)]))).toBe(true);
    expect(forSponsor(rpc('eth_sendRawTransaction', [await sign(100_000_000n)]))).toBe(false);
    expect(forSponsor(rpc('eth_chainId'))).toBe(false);
  });

  it('that fails neither ends the tunnel nor is tried twice', async () => {
    let spawned = 0;
    const messages: Array<{ sponsor?: boolean }> = [];
    const spawn = (): TunnelThread => {
      spawned += 1;
      let answer: (reply: { n: number; text?: string; error?: string }) => void = () => {};
      return {
        postMessage: (m) => {
          messages.push(m);
          setTimeout(() => answer(m.sponsor ? { n: m.n, error: 'FAILED' } : { n: m.n, text: 'ok' }), 1);
        },
        on: (event, listener) => void (event === 'message' && (answer = listener as never)),
        terminate: () => {}
      };
    };
    const send = createTunnel(spawn);
    expect(await send('a')).toBe('ok');
    await expect(send('b', true)).rejects.toThrow('FAILED');
    expect(await send('c')).toBe('ok');
    expect([spawned, messages.length]).toEqual([1, 3]);
  });
});
