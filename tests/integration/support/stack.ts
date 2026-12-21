// The real Worker bundle on Miniflare (D1, R2, Queues) wired to real contracts on a local chain.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { exportJWK, generateKeyPair } from 'jose';
import { Miniflare, convertV4MiniflareOptions, type V4MiniflareOptions } from 'miniflare';
import { keccak256, parseEther, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Envelope } from '../../../packages/types/src/index.ts';
import { startChain, stopSnarkWorkers } from './chain.ts';

const root = fileURLToPath(new URL('../../..', import.meta.url));
export const APP = 'https://app.saesame.test';
export const CONSUMER = 'https://consumer.saesame.test';
export const API = 'https://api.saesame.test';
export const hex = (n: number) => randomBytes(n).toString('hex');
export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export async function startStack(port: number) {
  const adminToken = hex(32);
  const schedulerToken = hex(32);
  const relayerKey = generatePrivateKey();
  const issuerKey = generatePrivateKey();

  const chain = await startChain(port, ['--slots-in-an-epoch', '1']);
  await chain.publicClient.request({ method: 'anvil_setBalance' as never, params: [privateKeyToAccount(relayerKey).address, `0x${parseEther('5').toString(16)}`] as never });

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
  const { privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });

  const options: V4MiniflareOptions & { bindings: Record<string, string> } = {
    modules: true,
    script: bundle.outputFiles[0]!.text,
    compatibilityDate: '2026-12-01',
    d1Databases: ['DB'],
    r2Buckets: ['CONTENT'],
    queueProducers: { JOBS: 'saesame-jobs' },
    queueConsumers: { 'saesame-jobs': { maxBatchSize: 10, maxBatchTimeout: 1 } },
    bindings: {
      BSC_TESTNET_RPC_URL: chain.url,
      GATE_REGISTRY_ADDRESS: chain.registry,
      ACTION_GATE_ADDRESS: chain.actionGate,
      SEMAPHORE_VERIFIER_ADDRESS: chain.verifier,
      CONTRACT_CODE_HASHES: `registry=${await codeHash(chain.registry)},actionGate=${await codeHash(chain.actionGate)},verifier=${await codeHash(chain.verifier)}`,
      APP_ALLOWED_ORIGINS: `${APP},${CONSUMER}`,
      RELAYER_MAX_GAS_BUDGET_WEI: parseEther('1').toString(),
      SCHEDULER_DRIVER: 'cron-job.org',
      RELAYER_PRIVATE_KEY: relayerKey,
      ISSUER_SIGNING_KEY: issuerKey,
      CAPABILITY_SIGNING_PRIVATE_KEY: JSON.stringify({ ...(await exportJWK(privateKey)), alg: 'EdDSA' }),
      ADMIN_AUTH_SECRET: sha256(adminToken),
      SCHEDULER_AUTH_TOKEN: schedulerToken
    }
  };
  const mf = new Miniflare(convertV4MiniflareOptions(options));
  const db = async () => mf.getD1Database('DB');

  const migrations = `${root}/apps/api/migrations`;
  for (const file of readdirSync(migrations).sort()) {
    const sql = readFileSync(`${migrations}/${file}`, 'utf8').replace(/^\s*--.*$/gm, '');
    for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) await (await db()).prepare(statement).run();
  }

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
    for (let i = 0; i < 80; i++) {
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
    throw new Error('operations did not settle');
  }

  async function stop(): Promise<void> {
    await mf.dispose();
    chain.stop();
    await stopSnarkWorkers();
  }

  return { chain, mf, options, db, call, drain, stop, adminToken, schedulerToken, relayerKey, issuerKey };
}

export type Stack = Awaited<ReturnType<typeof startStack>>;
