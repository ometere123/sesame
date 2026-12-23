// The real Worker bundle on Miniflare (D1, R2, Queues) wired to real contracts on a local chain.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { exportJWK, generateKeyPair } from 'jose';
import { Miniflare, convertV4MiniflareOptions, type V4MiniflareOptions } from 'miniflare';
import { keccak256, parseEther, toFunctionSelector, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Envelope } from '../../../packages/types/src/index.ts';
import { startChain, stopSnarkWorkers } from './chain.ts';

const root = fileURLToPath(new URL('../../..', import.meta.url));
export const APP = 'https://app.saesame.test';
export const CONSUMER = 'https://consumer.saesame.test';
export const API = 'https://api.saesame.test';
export const hex = (n: number) => randomBytes(n).toString('hex');
export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/**
 * Sits between the Worker and anvil so a test can pause chosen reads. Publication reads the gate
 * from the chain between checking for a pending update and writing one, so pausing that read lets a
 * test fix the order of two requests instead of hoping for a race.
 */
async function startRpcProxy(target: string) {
  const GET_GATE = toFunctionSelector('getGate(bytes32)').slice(2);
  const held: Array<() => void> = [];
  let holding = false;
  /** Every JSON-RPC method asked for, in order. */
  const seen: string[] = [];
  /** Methods answered as if they had worked, without passing them on. */
  const swallowed = new Set<string>();
  /** Methods the node fails to answer. */
  const failing = new Set<string>();
  /** Called with each request before it is passed on. */
  const taps: Array<(body: string) => Promise<void>> = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', async () => {
      const { id, method } = JSON.parse(body) as { id: number; method: string };
      seen.push(method);
      for (const tap of taps) await tap(body);
      if (failing.has(method)) return void response.writeHead(502).end();
      if (swallowed.has(method)) {
        response.writeHead(200, { 'content-type': 'application/json' });
        return void response.end(JSON.stringify({ jsonrpc: '2.0', id, result: `0x${'0'.repeat(64)}` }));
      }
      if (holding && body.includes(GET_GATE)) await new Promise<void>((release) => held.push(release));
      const reply = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      response.writeHead(reply.status, { 'content-type': 'application/json' });
      response.end(await reply.text());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    swallowed,
    failing,
    taps,
    /** From now on every getGate read waits until released. */
    hold: () => void (holding = true),
    /** Resolves once this many reads are waiting. */
    async waiting(count: number) {
      for (let i = 0; held.length < count; i++) {
        if (i > 500) throw new Error(`only ${held.length} of ${count} reads arrived`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
    /** Lets the oldest waiting read through. */
    releaseOne: () => held.shift()?.(),
    /** Stops pausing and lets everything through. */
    releaseAll() {
      holding = false;
      for (const release of held.splice(0)) release();
    },
    close: () => new Promise<void>((resolve) => void server.close(() => resolve()))
  };
}

type Outbound = (request: Request) => Promise<Response>;

/**
 * Stands in for one Nym relay: takes the Worker's JSON-RPC calls with the right token and passes them
 * to the chain after a delay. `down` makes it answer the way a relay without a tunnel does. It
 * carries nothing through Nym, so it shows how the Worker behaves, never how traffic is routed.
 */
export function relayStub(token: string, delayMs = 0) {
  /** `refuses`: answers 403 to anything that mentions this, as a relay does for a key it does not list. */
  const state = { chainUrl: '', down: false, refuses: '', calls: [] as string[] };
  const answer: Outbound = async (request) => {
    const body = await request.text();
    if (request.headers.get('authorization') !== `Bearer ${token}`) return new Response(null, { status: 401 });
    state.calls.push([JSON.parse(body) as { method: string } | Array<{ method: string }>].flat().map((r) => r.method).join(','));
    if (state.down) return Response.json({ error: 'The Nym tunnel did not answer.' }, { status: 502 });
    if (state.refuses && body.toLowerCase().includes(state.refuses)) return Response.json({ error: 'request not allowed' }, { status: 403 });
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    const reply = await fetch(state.chainUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    return new Response(await reply.text(), { status: reply.status, headers: { 'content-type': 'application/json' } });
  };
  return { state, answer };
}

export interface StackOptions {
  /** Arguments for the local chain, instead of mining a block per transaction. */
  chainArgs?: string[];
  /** More Worker bindings. */
  bindings?: Record<string, string>;
  /** Stand-ins for other hosts the Worker calls. Anything not named here goes out as it is. */
  outbound?: Record<string, Outbound>;
  /** Called with the chain's address before the Worker starts. */
  chainReady?: (url: string) => void;
}

export async function startStack(port: number, extra: StackOptions = {}) {
  const adminToken = hex(32);
  const schedulerToken = hex(32);
  const relayerKey = generatePrivateKey();
  const issuerKey = generatePrivateKey();

  const chain = await startChain(port, extra.chainArgs ?? ['--slots-in-an-epoch', '1']);
  await chain.publicClient.request({ method: 'anvil_setBalance' as never, params: [privateKeyToAccount(relayerKey).address, `0x${parseEther('5').toString(16)}`] as never });

  extra.chainReady?.(chain.url);
  const rpcProxy = await startRpcProxy(chain.url);
  const bundle = await build({
    entryPoints: [`${root}/apps/api/src/index.ts`],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    conditions: ['workerd', 'worker', 'browser'],
    logLevel: 'error'
  });
  const codeHash = async (address: Hex) => keccak256((await chain.publicClient.getCode({ address }))!);
  const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });

  const options: V4MiniflareOptions & { bindings: Record<string, string> } = {
    modules: true,
    script: bundle.outputFiles[0]!.text,
    compatibilityDate: '2026-12-01',
    d1Databases: ['DB'],
    r2Buckets: ['CONTENT'],
    queueProducers: { JOBS: 'saesame-jobs' },
    queueConsumers: { 'saesame-jobs': { maxBatchSize: 10, maxBatchTimeout: 0 } },
    ...(extra.outbound
      ? {
          outboundService: (async (request: Request) => {
            const stand = extra.outbound![new URL(request.url).host];
            if (stand) return stand(request);
            const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
            // Connection headers belong to the hop they came on, and fetch refuses some of them.
            const headers = Object.fromEntries([...request.headers].filter(([name]) => name === 'content-type' || name === 'authorization'));
            return fetch(request.url, { method: request.method, headers, ...(body ? { body } : {}) });
          }) as never
        }
      : {}),
    bindings: {
      BSC_TESTNET_RPC_URL: rpcProxy.url,
      GATE_REGISTRY_ADDRESS: chain.registry,
      ACTION_GATE_ADDRESS: chain.actionGate,
      SEMAPHORE_VERIFIER_ADDRESS: chain.verifier,
      CONTRACT_CODE_HASHES: `registry=${await codeHash(chain.registry)},actionGate=${await codeHash(chain.actionGate)},verifier=${await codeHash(chain.verifier)}`,
      APP_ALLOWED_ORIGINS: `${APP},${CONSUMER}`,
      LIBRARY_ORIGIN: CONSUMER,
      RELAYER_MAX_GAS_BUDGET_WEI: parseEther('1').toString(),
      SCHEDULER_DRIVER: 'cron-job.org',
      RELAYER_PRIVATE_KEY: relayerKey,
      ISSUER_SIGNING_KEY: issuerKey,
      CAPABILITY_SIGNING_PRIVATE_KEY: JSON.stringify({ ...(await exportJWK(privateKey)), alg: 'EdDSA' }),
      ADMIN_AUTH_SECRET: sha256(adminToken),
      SCHEDULER_AUTH_TOKEN: schedulerToken,
      ...extra.bindings
    }
  };
  const mf = new Miniflare(convertV4MiniflareOptions(options));
  const db = async () => mf.getD1Database('DB');

  /** Applies the migrations whose number is in this range. */
  async function migrate(from = 0, to = Infinity): Promise<void> {
    const migrations = `${root}/apps/api/migrations`;
    for (const file of readdirSync(migrations).sort()) {
      if (Number.parseInt(file) < from || Number.parseInt(file) > to) continue;
      const sql = readFileSync(`${migrations}/${file}`, 'utf8').replace(/^\s*--.*$/gm, '');
      for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) await (await db()).prepare(statement).run();
    }
  }
  await migrate();

  async function call<T = unknown>(method: string, path: string, init: { body?: unknown; token?: string; headers?: Record<string, string> } = {}) {
    const response = await mf.dispatchFetch(`${API}${path}`, {
      method,
      headers: {
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...init.headers
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) })
    });
    const text = await response.text();
    let envelope: Envelope<T> | null = null;
    try {
      envelope = JSON.parse(text) as Envelope<T>;
    } catch {
      // Snapshots are served as raw canonical bytes.
    }
    return { status: response.status, headers: response.headers, text, envelope, data: envelope?.data as T, code: envelope?.error?.code };
  }

  /** Mines blocks and runs the reconcile job until no chain operation is open. */
  async function drain(): Promise<void> {
    const mine = () => chain.publicClient.request({ method: 'anvil_mine' as never, params: ['0x3'] as never });
    // Longer than a lane stays taken after a pass that was cut off.
    const until = Date.now() + 30_000;
    while (Date.now() < until) {
      await mine();
      await (await db()).prepare(`UPDATE job_runs SET last_started = 0 WHERE name = 'reconcile'`).run();
      await call('POST', '/v1/internal/jobs/reconcile', { token: schedulerToken });
      const open = await (await db()).prepare(`SELECT COUNT(*) AS n FROM operations WHERE status IN ('queued','submitted','reconciling')`).first<{ n: number }>();
      if (open?.n === 0) {
        await mine();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const open = await (await db()).prepare(`SELECT kind, status, reason, attempts, relayer, tx_nonce FROM operations WHERE status IN ('queued','submitted','reconciling')`).all();
    const lanes = await (await db()).prepare('SELECT * FROM relayer_lanes').all();
    throw new Error(`operations did not settle: ${JSON.stringify({ now: Math.floor(Date.now() / 1000), open: open.results, lanes: lanes.results })}`);
  }

  /** Runs one scheduled job now, whenever it last ran. */
  async function runJob(name: 'reconcile' | 'sync' | 'cleanup'): Promise<string> {
    await (await db()).prepare('UPDATE job_runs SET last_started = 0, lease_until = 0 WHERE name = ?1').bind(name).run();
    return (await call<{ detail?: string }>('POST', `/v1/internal/jobs/${name}`, { token: schedulerToken })).data?.detail ?? '';
  }

  async function stop(): Promise<void> {
    await mf.dispose();
    await rpcProxy.close();
    chain.stop();
    await stopSnarkWorkers();
  }

  /** The public half of the key that signs access grants, for servers that verify them. */
  const grantKey = await exportJWK(publicKey);

  return { grantKey, chain, rpcProxy, mf, options, db, migrate, call, drain, runJob, stop, adminToken, schedulerToken, relayerKey, issuerKey };
}

export type Stack = Awaited<ReturnType<typeof startStack>>;
