/**
 * Concurrent judge journeys against the deployed service: does one visitor's session slow or break
 * another's?
 *
 *   pnpm test:load                 eight visitors at once
 *   LOAD_VISITORS=4 pnpm test:load
 *
 * This measures the service and the chain only. Requests go DIRECTLY from this machine, not through
 * Nym, so it is not routing or privacy evidence. It creates real testnet transactions, paid by the
 * relayer within its budget.
 */
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  createPrivacyTransport, createSaesameClient, newHolderSecret, commitmentOf, withAdmission,
  type Access, type Claim, type MixDriver
} from '../../packages/sdk/src/index.ts';

const API = process.env.API_URL ?? 'https://saesame-api.delealufejoel.workers.dev';
const RPC = 'https://bsc-testnet-rpc.publicnode.com';
const APP = 'https://saesame.vercel.app';
const VISITORS = Number(process.env.LOAD_VISITORS ?? 8);
const artifacts = {
  wasm: new Uint8Array(readFileSync('apps/web/public/artifacts/semaphore-10.wasm')),
  zkey: new Uint8Array(readFileSync('apps/web/public/artifacts/semaphore-10.zkey'))
};
const deployment = JSON.parse(readFileSync('deployments/bsc-testnet.json', 'utf8'));

// The test stands in for the mixnet driver. No claim about privacy rests on this run.
const direct: MixDriver = { setup: async () => {}, state: async () => 'ready', disconnect: async () => {}, fetch: (url, init) => fetch(url, init) };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const codeOf = (error: unknown) => (error as { code?: string }).code ?? (error as Error).message;

interface Step { name: string; ms: number; ok: boolean; code?: string }

async function visitor(index: number) {
  const steps: Step[] = [];
  const transport = createPrivacyTransport({ allowedOrigins: [API, RPC], driver: direct });
  const client = createSaesameClient({
    transport, apiUrl: API, rpcUrl: RPC,
    contracts: { registry: deployment.contracts.GateRegistry.address, actionGate: deployment.contracts.ActionGate.address },
    audience: APP, trustedIssuers: ['0xC27F0982e0F170412BCE0884D08012bf6b5a05F0'],
    loadArtifacts: async () => artifacts
  });
  await client.connect();

  const api = <T>(path: string, init: { token?: string; body?: unknown } = {}): Promise<T> =>
    withAdmission((work) => once<T>(path, work ? { ...init, body: { ...(init.body as object), work } } : init));

  async function once<T>(path: string, init: { token?: string; body?: unknown }): Promise<T> {
    const response = await transport.privacyFetch(`${API}${path}`, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: { ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) })
    });
    const text = await response.text();
    let reply: { ok: boolean; data?: T; error?: { code: string; admission?: unknown } };
    try {
      reply = JSON.parse(text);
    } catch {
      // A platform error page, such as the CPU limit, is not the service's envelope.
      throw Object.assign(new Error(`HTTP ${response.status}`), { code: `HTTP_${response.status}_${/1102/.test(text) ? '1102' : 'NOT_JSON'}` });
    }
    if (!reply.ok) throw Object.assign(new Error(reply.error!.code), { code: reply.error!.code, admission: reply.error!.admission });
    return reply.data!;
  }

  async function step<T>(name: string, work: () => Promise<T>, expected?: string): Promise<T | undefined> {
    const started = Date.now();
    try {
      const value = await work();
      steps.push({ name, ms: Date.now() - started, ok: expected === undefined, ...(expected ? { code: 'accepted' } : {}) });
      return value;
    } catch (error) {
      steps.push({ name, ms: Date.now() - started, ok: codeOf(error) === expected, code: codeOf(error) });
      return undefined;
    }
  }

  const secret = newHolderSecret();
  const token = randomBytes(32).toString('hex');
  const session = await step('create a session', () =>
    api<{ sessionId: string; gateId: `0x${string}`; actionId: `0x${string}` }>('/v1/demo/sessions', {
      body: { commitment: commitmentOf(secret).toString(), tokenHash: createHash('sha256').update(token).digest('hex') }
    })
  );
  if (!session) return { index, steps };

  const stage = async (wanted: string) => {
    for (let i = 0; i < 120; i++) {
      const view = await api<{ stage: string }>(`/v1/demo/sessions/${session.sessionId}`, { token });
      if (view.stage === wanted) return;
      if (view.stage === 'failed') throw Object.assign(new Error('failed'), { code: 'SESSION_FAILED' });
      await sleep(2500);
    }
    throw Object.assign(new Error('slow'), { code: 'TIMED_OUT' });
  };
  await step('gate ready on chain', () => stage('ready'));
  const access = await step<Access>('prove membership', () => client.proveAccess({ gateId: session.gateId, secret }));
  if (access) await step('read protected content', () => client.fetchResource(access, access.resources[0]!.id));
  const claim = await step<Claim>('submit a redemption', async () => client.submitClaim(await client.prepareClaim({ gateId: session.gateId, actionId: session.actionId, secret })));
  if (claim) {
    await step('redemption confirmed', async () => {
      for (let i = 0; i < 120; i++) {
        const view = await client.getRedemptionStatus(claim);
        if (view.status === 'confirmed') return;
        if (view.status === 'rejected') throw Object.assign(new Error('rejected'), { code: view.reason });
        await sleep(2500);
      }
      throw Object.assign(new Error('slow'), { code: 'TIMED_OUT' });
    });
    await step('second redemption refused', async () => client.submitClaim(await client.prepareClaim({ gateId: session.gateId, actionId: session.actionId, secret })), 'NULLIFIER_USED');
  }
  await step('outsider refused', () => client.proveAccess({ gateId: session.gateId, secret: newHolderSecret() }), 'REVOKED');
  await step('revoke own membership', async () => {
    await api(`/v1/demo/sessions/${session.sessionId}/revoke`, { token, body: {} });
    await stage('revoked');
  });
  if (access) await step('old grant refused', () => client.fetchResource(access, access.resources[0]!.id), 'STALE_ROOT');
  await step('new proof refused', () => client.proveAccess({ gateId: session.gateId, secret }), 'REVOKED');
  return { index, steps };
}

const startedAt = new Date();
const results = await Promise.all(Array.from({ length: VISITORS }, (_, i) => visitor(i)));
const names = [...new Set(results.flatMap((r) => r.steps.map((s) => s.name)))];
const summary = names.map((name) => {
  const all = results.flatMap((r) => r.steps.filter((s) => s.name === name));
  const times = all.map((s) => s.ms).sort((a, b) => a - b);
  return {
    step: name,
    passed: all.filter((s) => s.ok).length,
    of: VISITORS,
    medianMs: times[Math.floor(times.length / 2)],
    maxMs: times.at(-1),
    failures: [...new Set(all.filter((s) => !s.ok).map((s) => s.code))]
  };
});
const report = {
  kind: 'saesame.load',
  note: 'Concurrent demo journeys sent directly to the deployed service, not through Nym. Capacity evidence only.',
  api: API,
  visitors: VISITORS,
  startedAt: startedAt.toISOString(),
  finishedAt: new Date().toISOString(),
  commit: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(),
  status: summary.every((s) => s.passed === s.of) ? 'passed' : 'failed',
  wallClockMs: Date.now() - startedAt.getTime(),
  summary
};
console.table(summary.map(({ step, passed, of, medianMs, maxMs, failures }) => ({ step, passed: `${passed}/${of}`, medianMs, maxMs, failures: failures.join(' ') })));
console.log(report.status, `${(report.wallClockMs / 1000).toFixed(0)}s`);
writeFileSync('evidence/public/load.json', `${JSON.stringify(report, null, 2)}\n`);
// snarkjs keeps worker threads alive.
await (globalThis as { curve_bn128?: { terminate(): Promise<void> } }).curve_bn128?.terminate();
process.exit(report.status === 'passed' ? 0 : 1);
