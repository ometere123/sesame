// The real Worker bundle on Miniflare (D1, R2, Queues) against real contracts on a local chain,
// driven with real Semaphore proofs. Nym is not involved here; routing is tested separately.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { exportJWK, generateKeyPair } from 'jose';
import { Miniflare, convertV4MiniflareOptions, type V4MiniflareOptions } from 'miniflare';
import { keccak256, parseEther, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actionGateAbi } from '../../packages/contracts/generated/index.ts';
import { commitmentOf, newHolderSecret, proveMembership, verifySnapshot, ProofError } from '../../packages/proofs/src/index.ts';
import {
  actionIdFor, documentHash, loginMessage, loginScope, redeemMessage, redeemScope,
  type ChallengeView, type Envelope, type GateView, type GrantView, type MembershipProof
} from '../../packages/types/src/index.ts';
import { ARTIFACTS, startChain, stopSnarkWorkers, type LocalChain } from './support/chain.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const APP = 'https://app.saesame.test';
const CONSUMER = 'https://consumer.saesame.test';
const hex = (n: number) => randomBytes(n).toString('hex');
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

const ADMIN_TOKEN = hex(32);
const SCHEDULER_TOKEN = hex(32);
const relayerKey = generatePrivateKey();
const issuerKey = generatePrivateKey();
const secrets = Array.from({ length: 20 }, () => newHolderSecret()); // fictional members

let chain: LocalChain;
let mf: Miniflare;
let options: V4MiniflareOptions & { bindings: Record<string, string> };
let gateId: Hex;
let deadline = 0;
const actionId = actionIdFor('demo-workshop');

async function call<T = unknown>(method: string, path: string, init: { body?: unknown; token?: string; headers?: Record<string, string> } = {}) {
  const response = await mf.dispatchFetch(`https://api.saesame.test${path}`, {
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
const admin = <T>(method: string, path: string, body?: unknown) => call<T>(method, `/v1/issuer${path}`, { body, token: ADMIN_TOKEN });

const db = async () => mf.getD1Database('DB');

/** Mines blocks and runs the reconcile job until no chain operation is open. */
async function drain(): Promise<void> {
  for (let i = 0; i < 80; i++) {
    await chain.publicClient.request({ method: 'anvil_mine' as never, params: ['0x3'] as never });
    await (await db()).prepare(`UPDATE job_runs SET last_started = 0 WHERE name = 'reconcile'`).run();
    await call('POST', '/v1/internal/jobs/reconcile', { token: SCHEDULER_TOKEN });
    const open = await (await db()).prepare(`SELECT COUNT(*) AS n FROM operations WHERE status IN ('queued','submitted','reconciling')`).first<{ n: number }>();
    if (open?.n === 0) {
      await chain.publicClient.request({ method: 'anvil_mine' as never, params: ['0x3'] as never });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('operations did not settle');
}

const gateView = async () => (await call<GateView>('GET', `/v1/gates/${gateId}`)).data;

async function snapshot(gate: GateView) {
  const response = await call('GET', `/v1/gates/${gateId}/snapshots/${gate.epoch}`);
  return verifySnapshot(response.text, { registry: chain.registry, gateId, epoch: gate.epoch, root: BigInt(gate.root), snapshotHash: gate.snapshotHash });
}

async function challenge(audience = APP) {
  return call<ChallengeView>('POST', '/v1/challenges', { body: { gateId, audience, purpose: 'login' } });
}

async function loginProof(secret: Uint8Array, issued: ChallengeView, audience = APP) {
  const gate = await gateView();
  const { group } = await snapshot(gate);
  const context = { chainId: 97, registry: chain.registry, gateId, epoch: gate.epoch, root: group.root, challengeId: issued.challengeId, nonce: issued.nonce, audience, expiresAt: issued.expiresAt };
  return proveMembership({ secret, group, scope: loginScope(context), message: loginMessage(context), artifacts: ARTIFACTS });
}

const verifyBody = (issued: ChallengeView, proof: MembershipProof, audience = APP) => ({ gateId, challengeId: issued.challengeId, nonce: issued.nonce, audience, proof });

async function login(secret: Uint8Array, audience = APP) {
  const issued = (await challenge(audience)).data;
  return call<GrantView>('POST', '/v1/verify', { body: verifyBody(issued, await loginProof(secret, issued, audience), audience) });
}

async function redemption(secret: Uint8Array, statusToken: string, ticketCommitment: Hex = `0x${sha256(statusToken + 'ticket')}`) {
  const gate = await gateView();
  const { group } = await snapshot(gate);
  const context = { chainId: 97, actionGate: chain.actionGate, gateId, actionId, epoch: gate.epoch, root: group.root, ticketCommitment, deadline };
  const proof = await proveMembership({ secret, group, scope: redeemScope(context), message: redeemMessage(context), artifacts: ARTIFACTS });
  return { gateId, actionId, epoch: gate.epoch, nullifier: proof.nullifier, ticketCommitment, points: proof.points, statusHash: sha256(statusToken) };
}

const redeemedCount = async () =>
  (await chain.publicClient.readContract({ address: chain.actionGate, abi: actionGateAbi, functionName: 'getAction', args: [gateId, actionId] })).redeemed;

beforeAll(async () => {
  chain = await startChain(8953, ['--slots-in-an-epoch', '1']);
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

  options = {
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
      ADMIN_AUTH_SECRET: sha256(ADMIN_TOKEN),
      SCHEDULER_AUTH_TOKEN: SCHEDULER_TOKEN
    }
  };
  mf = new Miniflare(convertV4MiniflareOptions(options));

  const migrations = `${root}/apps/api/migrations`;
  for (const file of readdirSync(migrations).sort()) {
    const sql = readFileSync(`${migrations}/${file}`, 'utf8').replace(/^\s*--.*$/gm, '');
    for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) await (await db()).prepare(statement).run();
  }
});

afterAll(async () => {
  await mf?.dispose();
  chain?.stop();
  await stopSnarkWorkers();
});

describe('Worker lifecycle', () => {
  it('reports health without exposing secrets', async () => {
    const health = await call<Record<string, unknown>>('GET', '/v1/health');
    expect(health.data).toMatchObject({ chainId: 97, chain: 'ok', adminConfigured: true });
    for (const secret of [relayerKey, issuerKey, SCHEDULER_TOKEN, sha256(ADMIN_TOKEN)]) expect(health.text).not.toContain(secret.replace(/^0x/, ''));
    expect((health.data.capabilityKey as Record<string, unknown>).d).toBeUndefined();
  });

  it('refuses unauthenticated administration and job calls', async () => {
    expect((await call('GET', '/v1/issuer/gates')).status).toBe(401);
    expect((await call('GET', '/v1/issuer/gates', { token: hex(32) })).status).toBe(401);
    expect((await call('POST', '/v1/internal/jobs/reconcile')).status).toBe(401);
    expect((await call('POST', '/v1/internal/jobs/reconcile', { token: hex(32) })).status).toBe(401);
    expect((await call('POST', `/v1/internal/jobs/reconcile?token=${SCHEDULER_TOKEN}`)).status).toBe(401);
  });

  it('creates a gate with protected content and anchors it on chain', async () => {
    deadline = Math.floor(Date.now() / 1000) + 86_400;
    const created = await admin<{ gateId: Hex; operations: string[] }>('POST', '/gates', {
      name: 'demo-portal',
      title: 'Demo portal',
      audiences: [APP, CONSUMER],
      issuerStatement: 'Synthetic pilot. All members are fictional.',
      resources: [{ id: 'handbook', title: 'Member handbook', audiences: [APP], body: 'Members-only text.' }],
      actions: [{ name: 'demo-workshop', title: 'Workshop seat', deadline, capacity: 10 }],
      members: secrets.map((s) => commitmentOf(s).toString())
    });
    expect(created.status).toBe(202);
    gateId = created.data.gateId;
    await drain();
    const gate = await gateView();
    expect(gate).toMatchObject({ epoch: 1, paused: false });
    expect(gate.policyHash).toBe(documentHash(gate.policy));
    expect(gate.actions).toEqual([{ id: actionId, deadline, capacity: 10, redeemed: 0 }]);
    await expect(snapshot(gate)).resolves.toBeDefined();
  });

  it('serves every holder the same snapshot bytes', async () => {
    const gate = await gateView();
    const a = await call('GET', `/v1/gates/${gateId}/snapshots/${gate.epoch}`);
    const b = await call('GET', `/v1/gates/${gateId}/snapshots/${gate.epoch}`, { headers: { 'x-holder': 'other' } });
    expect(a.text).toBe(b.text);
    expect(a.headers.get('cache-control')).toBe('no-store');
  });

  it('grants access once per challenge and serves the protected content', async () => {
    const issued = (await challenge()).data;
    const proof = await loginProof(secrets[0]!, issued);
    const attempts = await Promise.all(Array.from({ length: 10 }, () => call<GrantView>('POST', '/v1/verify', { body: verifyBody(issued, proof) })));
    const granted = attempts.filter((a) => a.status === 200);
    expect(granted).toHaveLength(1);
    expect(attempts.filter((a) => a.code === 'CHALLENGE_USED')).toHaveLength(9);

    const capability = granted[0]!.data.capability;
    const claims = JSON.parse(Buffer.from(capability.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>;
    expect(claims.sub).toBeUndefined();
    expect(JSON.stringify(claims)).not.toContain(proof.nullifier);
    const resource = await call<{ body: string }>('GET', '/v1/resources/handbook', { token: capability });
    expect(resource.data.body).toBe('Members-only text.');
  });

  it('rejects bad challenges, audiences and proofs', async () => {
    expect((await challenge('https://evil.example')).code).toBe('FORBIDDEN');
    const issued = (await challenge()).data;
    const proof = await loginProof(secrets[1]!, issued);
    expect((await call('POST', '/v1/verify', { body: verifyBody(issued, proof, CONSUMER) })).code).toBe('INVALID_CHALLENGE');
    expect((await call('POST', '/v1/verify', { body: { ...verifyBody(issued, proof), nonce: `0x${hex(32)}` } })).code).toBe('INVALID_CHALLENGE');
    const tampered = { ...proof, points: [proof.points[1], proof.points[0], ...proof.points.slice(2)] as MembershipProof['points'] };
    expect((await call('POST', '/v1/verify', { body: verifyBody(issued, tampered) })).code).toBe('BAD_PROOF');
    // A proof for one challenge cannot be spent on another.
    const other = (await challenge()).data;
    expect((await call('POST', '/v1/verify', { body: verifyBody(other, proof) })).code).toBe('BAD_PROOF');
    expect((await call('GET', '/v1/resources/handbook', { token: `${hex(20)}.${hex(20)}.${hex(20)}` })).status).toBe(401);
  });

  it('limits a capability to the resources of its audience', async () => {
    const grant = await login(secrets[2]!, CONSUMER);
    expect(grant.data.resources).toEqual([]);
    expect((await call('GET', '/v1/resources/handbook', { token: grant.data.capability })).code).toBe('FORBIDDEN');
  });

  const statusToken = hex(32);
  let first: Awaited<ReturnType<typeof redemption>>;
  let operationId: string;

  it('redeems once even under concurrent submission', async () => {
    first = await redemption(secrets[0]!, statusToken);
    const attempts = await Promise.all(Array.from({ length: 6 }, () => call<{ operationId: string }>('POST', '/v1/redemptions', { body: first })));
    expect(attempts.every((a) => a.status === 200 || a.status === 202)).toBe(true);
    expect(new Set(attempts.map((a) => a.data.operationId)).size).toBe(1);
    operationId = attempts[0]!.data.operationId;
    await drain();
    const status = await call<{ status: string; txHash: Hex }>('GET', `/v1/redemptions/${operationId}`, { token: statusToken });
    expect(status.data.status).toBe('confirmed');
    const receipt = await chain.publicClient.getTransactionReceipt({ hash: status.data.txHash });
    expect(receipt.status).toBe('success');
    expect(receipt.from.toLowerCase()).toBe(privateKeyToAccount(relayerKey).address.toLowerCase());
    expect(await redeemedCount()).toBe(1);
  });

  it('gives a copied proof neither the status nor a second ticket', async () => {
    expect((await call('GET', `/v1/redemptions/${operationId}`, { token: hex(32) })).status).toBe(404);
    // Everything in `first` is public calldata once mined; without the status token it is useless.
    const copied = await call('POST', '/v1/redemptions', { body: { ...first, statusHash: sha256(hex(32)) } });
    expect(copied.code).toBe('NULLIFIER_USED');
    const altered = await call('POST', '/v1/redemptions', { body: { ...first, ticketCommitment: `0x${hex(32)}` } });
    expect(altered.code).toBe('NULLIFIER_USED');
    expect(await redeemedCount()).toBe(1);
  });

  it('purges proof material and keeps no member linkage in verification tables', async () => {
    const operations = await (await db()).prepare('SELECT * FROM operations').all();
    for (const row of operations.results) expect([row.payload, row.raw_tx]).toEqual([null, null]);
    const dump = JSON.stringify([operations.results, (await (await db()).prepare('SELECT * FROM challenges').all()).results]);
    for (const secret of secrets) expect(dump).not.toContain(commitmentOf(secret).toString());
  });

  it('revokes a member: new epoch, old capabilities and proofs stop working', async () => {
    const before = await login(secrets[3]!);
    expect(before.status).toBe(200);
    const stale = await redemption(secrets[4]!, hex(32));
    const staleChallenge = (await challenge()).data;
    const staleLogin = await loginProof(secrets[4]!, staleChallenge);

    const revoked = await admin<{ epoch: number }>('POST', '/revocations', { gateId, commitments: [commitmentOf(secrets[3]!).toString()] });
    expect(revoked.data.epoch).toBe(2);
    // A second change must wait, and must not half-apply.
    expect((await admin('POST', '/revocations', { gateId, commitments: [commitmentOf(secrets[5]!).toString()] })).code).toBe('UPDATE_IN_PROGRESS');
    const marked = await (await db()).prepare('SELECT COUNT(*) AS n FROM issuer_members WHERE revoked_epoch IS NOT NULL').first<{ n: number }>();
    expect(marked?.n).toBe(1);
    await drain();

    expect((await gateView()).epoch).toBe(2);
    expect((await call('GET', '/v1/resources/handbook', { token: before.data.capability })).code).toBe('STALE_ROOT');
    expect((await call('POST', '/v1/verify', { body: verifyBody(staleChallenge, staleLogin) })).code).toBe('STALE_ROOT');
    expect((await call('POST', '/v1/redemptions', { body: stale })).code).toBe('STALE_ROOT');
    await expect(loginProof(secrets[3]!, (await challenge()).data)).rejects.toBeInstanceOf(ProofError);
    expect((await login(secrets[5]!)).status).toBe(200);
  });

  it('keeps one-use across the root rotation', async () => {
    const again = await redemption(secrets[0]!, hex(32));
    expect(again.nullifier).toBe(first.nullifier);
    expect((await call('POST', '/v1/redemptions', { body: again })).code).toBe('NULLIFIER_USED');
  });

  it('enrols a new holder by invitation and publishes a new epoch', async () => {
    const invite = (await admin<{ invites: string[] }>('POST', '/invites', { gateId, count: 1 })).data.invites[0]!;
    const secret = newHolderSecret();
    const commitment = commitmentOf(secret).toString();
    expect((await call('POST', '/v1/enrollments', { body: { invite, commitment } })).status).toBe(201);
    expect((await call('POST', '/v1/enrollments', { body: { invite, commitment } })).code).toBe('INVITE_INVALID');
    await expect(loginProof(secret, (await challenge()).data)).rejects.toBeInstanceOf(ProofError);
    expect((await admin('POST', '/publish', { gateId })).status).toBe(202);
    await drain();
    expect((await login(secret)).status).toBe(200);
    expect((await admin('POST', '/publish', { gateId })).code).toBe('INVALID_REQUEST');
    const epochs = (await admin<{ epochs: Array<{ epoch: number; anchored_at: number | null }> }>('GET', `/roots/${gateId}`)).data.epochs;
    expect(epochs.map((e) => e.epoch)).toEqual([1, 2, 3]);
    expect(epochs.every((e) => e.anchored_at !== null)).toBe(true);
  });

  it('closes access while the gate is paused', async () => {
    const grant = await login(secrets[6]!);
    await admin('POST', '/pause', { gateId, paused: true });
    await drain();
    expect((await challenge()).code).toBe('GATE_PAUSED');
    expect((await call('GET', '/v1/resources/handbook', { token: grant.data.capability })).code).toBe('GATE_PAUSED');
    await admin('POST', '/pause', { gateId, paused: false });
    await drain();
    expect((await challenge()).status).toBe(201);
  });

  it('runs each scheduled job once per window and reports what it did', async () => {
    const run = async (job: string) => (await call<{ outcome: string; detail?: string }>('POST', `/v1/internal/jobs/${job}`, { token: SCHEDULER_TOKEN })).data;
    expect(await run('sync')).toMatchObject({ outcome: 'ran', detail: 'checked=1 in_sync=1' });
    expect(await run('sync')).toMatchObject({ outcome: 'skipped' });
    await (await db()).prepare(`UPDATE challenges SET expires_at = 1`).run();
    expect((await run('cleanup')).detail).toMatch(/^challenges=[1-9]\d* /);
    expect((await call('POST', '/v1/internal/jobs/nothing', { token: SCHEDULER_TOKEN })).status).toBe(404);
    const health = await call<{ jobs: Array<{ name: string; runs: number }> }>('GET', '/v1/health');
    expect(health.data.jobs.find((j) => j.name === 'sync')?.runs).toBe(1);
  });

  it('sends no CORS headers to a browser origin', async () => {
    const response = await call('GET', `/v1/gates/${gateId}`, { headers: { origin: APP } });
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('stops relaying when the gas budget is spent', async () => {
    await mf.setOptions(convertV4MiniflareOptions({ ...options, bindings: { ...options.bindings, RELAYER_MAX_GAS_BUDGET_WEI: '1' } }));
    const token = hex(32);
    const accepted = await call<{ operationId: string }>('POST', '/v1/redemptions', { body: await redemption(secrets[7]!, token) });
    expect(accepted.status).toBe(202);
    await drain();
    const status = await call<{ status: string; reason: string }>('GET', `/v1/redemptions/${accepted.data.operationId}`, { token });
    expect(status.data).toMatchObject({ status: 'rejected', reason: 'BUDGET_EXHAUSTED' });
    expect(await redeemedCount()).toBe(1);
  });

  it('fails closed when the chain cannot be read', async () => {
    await mf.setOptions(convertV4MiniflareOptions({ ...options, bindings: { ...options.bindings, BSC_TESTNET_RPC_URL: 'http://127.0.0.1:1' } }));
    expect((await call('GET', `/v1/gates/${gateId}`)).status).toBe(503);
    expect((await challenge()).code).toBe('CHAIN_UNAVAILABLE');
    await mf.setOptions(convertV4MiniflareOptions(options));
  });
});
