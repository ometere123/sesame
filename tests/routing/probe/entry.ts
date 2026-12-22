// Browser side of the routing probe. Uses the production transport adapter.
// The "direct" helpers use the platform fetch on purpose: they are the synthetic
// baseline and never carry holder data.
import { createPrivacyTransport, type TransportError } from '../../../packages/nym-transport/src/index.ts';

const RPC = 'https://bsc-testnet-rpc.publicnode.com';
const ECHO = 'https://api.ipify.org';
// Repeats the request headers it received.
const MIRROR = 'https://httpbin.org';
// WBNB on BSC testnet; totalSupply() is a harmless public read.
const CALL = { to: '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd', data: '0x18160ddd' };

const transport = createPrivacyTransport({ allowedOrigins: [RPC, ECHO, MIRROR] });
const rpc = (method: string, params: unknown[]) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
const post = { method: 'POST' as const, headers: { 'content-type': 'application/json' } };

async function timed<T>(work: () => Promise<T>): Promise<{ ms: number; ok: boolean; value?: T; error?: string }> {
  const start = performance.now();
  try {
    const value = await work();
    return { ms: performance.now() - start, ok: true, value };
  } catch (error) {
    const e = error as TransportError;
    return { ms: performance.now() - start, ok: false, error: e.code ?? e.name };
  }
}

const probe = {
  connect: () => timed(() => transport.connect()),
  blockedBeforeConnect: () => timed(async () => (await transport.privacyFetch(RPC, { ...post, body: rpc('eth_chainId', []) })).status),
  mix: (method: string) =>
    timed(async () => {
      const params = method === 'eth_call' ? [CALL, 'finalized'] : [];
      return (await (await transport.privacyFetch(RPC, { ...post, body: rpc(method, params) })).json()) as { result?: string };
    }),
  direct: (method: string) =>
    timed(async () => {
      const params = method === 'eth_call' ? [CALL, 'finalized'] : [];
      return (await (await fetch(RPC, { ...post, body: rpc(method, params) })).json()) as { result?: string };
    }),
  mixIp: () => timed(async () => ((await (await transport.privacyFetch(`${ECHO}/?format=json`)).json()) as { ip: string }).ip),
  directIp: () => timed(async () => ((await (await fetch(`${ECHO}/?format=json`)).json()) as { ip: string }).ip),
  mixHeaders: () => timed(async () => ((await (await transport.privacyFetch(`${MIRROR}/headers`)).json()) as { headers: Record<string, string> }).headers),
  directHeaders: () => timed(async () => ((await (await fetch(`${MIRROR}/headers`)).json()) as { headers: Record<string, string> }).headers),
  disconnect: () => timed(() => transport.disconnect())
};

export type Probe = typeof probe;
(window as unknown as { probe: Probe }).probe = probe;
