// The real Worker bundle on Miniflare (D1, R2, Queues) against real contracts on a local chain,
// driven with real Semaphore proofs. Nym is not involved here; routing is tested separately.
import { decodeJwt, generateKeyPair, importJWK, SignJWT, type CryptoKey, type JWTPayload } from 'jose';
import { convertV4MiniflareOptions } from 'miniflare';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actionGateAbi } from '../../packages/contracts/generated/index.ts';
import { commitmentOf, newHolderSecret, proveMembership, verifySnapshot, ProofError } from '../../packages/proofs/src/index.ts';
import {
  actionIdFor, documentHash, loginMessage, loginScope, redeemMessage, redeemScope,
  type ChallengeView, type GateView, type GrantView, type MembershipProof,
  SNARK_SCALAR_FIELD
} from '../../packages/types/src/index.ts';
import { createPolicy, rpcBody } from '../../relay/src/policy.ts';
import { ARTIFACTS, type LocalChain } from './support/chain.ts';
import { APP, CONSUMER, hex, sha256, startStack, type Stack } from './support/stack.ts';

const secrets = Array.from({ length: 20 }, () => newHolderSecret()); // fictional members

let stack: Stack;
let chain: LocalChain;
let mf: Stack['mf'];
let options: Stack['options'];
let call: Stack['call'];
let drain: Stack['drain'];
let db: Stack['db'];
let ADMIN_TOKEN = '';
let SCHEDULER_TOKEN = '';
let relayerKey = '';
let issuerKey = '';
let gateId: Hex;
let deadline = 0;
const actionId = actionIdFor('demo-workshop');

const admin = <T>(method: string, path: string, body?: unknown) => call<T>(method, `/v1/issuer${path}`, { body, token: ADMIN_TOKEN });

const gateView = async () => (await call<GateView>('GET', `/v1/gates/${gateId}`)).data;

async function snapshot(gate: GateView) {
  const response = await call('GET', `/v1/gates/${gateId}/snapshots/${gate.epoch}`);
  return verifySnapshot(response.text, { registry: chain.registry, gateId, epoch: gate.epoch, root: BigInt(gate.root), snapshotHash: gate.snapshotHash });
}

async function challenge(audience = APP) {
  return call<ChallengeView>('POST', '/v1/challenges', { body: { gateId, audience, purpose: 'login', protocol: 2 } });
}

/** The holder randomness each proof was built with, found again by the proof's message. */
const holderNonces = new Map<string, Hex>();

async function loginProof(secret: Uint8Array, issued: ChallengeView, audience = APP) {
  const gate = await gateView();
  const { group } = await snapshot(gate);
  const holderNonce: Hex = `0x${hex(32)}`;
  const context = { chainId: 97, registry: chain.registry, gateId, epoch: gate.epoch, root: group.root, challengeId: issued.challengeId, nonce: issued.nonce, holderNonce, audience, expiresAt: issued.expiresAt };
  const proof = await proveMembership({ secret, group, scope: loginScope(context), message: loginMessage(context), artifacts: ARTIFACTS });
  holderNonces.set(proof.message, holderNonce);
  return proof;
}

const verifyBody = (issued: ChallengeView, proof: MembershipProof, audience = APP) => ({ gateId, challengeId: issued.challengeId, nonce: issued.nonce, holderNonce: holderNonces.get(proof.message)!, audience, proof });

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
  stack = await startStack(8953);
  ({ chain, mf, options, call, drain, db, adminToken: ADMIN_TOKEN, schedulerToken: SCHEDULER_TOKEN, relayerKey, issuerKey } = stack);
});

afterAll(async () => {
  await stack?.stop();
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
    expect(receipt.from.toLowerCase()).toBe(privateKeyToAccount(relayerKey as Hex).address.toLowerCase());
    expect(await redeemedCount()).toBe(1);
  });

  it('gives a copied proof neither the status nor a second ticket', async () => {
    expect((await call('GET', `/v1/redemptions/${operationId}`, { token: hex(32) })).status).toBe(404);
    // Everything in `first` is public calldata once mined; without the status token it is useless.
    const copied = await call('POST', '/v1/redemptions', { body: { ...first, statusHash: sha256(hex(32)) } });
    expect(copied.code).toBe('NULLIFIER_USED');
    const altered = await call('POST', '/v1/redemptions', { body: { ...first, ticketCommitment: `0x${hex(32)}` } });
    expect(altered.code).toBe('NULLIFIER_USED');
    // The same nullifier written another way (plus the field order) is not a second credential.
    const aliased = { ...first, nullifier: (BigInt(first.nullifier) + SNARK_SCALAR_FIELD).toString(), statusHash: sha256(hex(32)) };
    expect((await call('POST', '/v1/redemptions', { body: aliased })).code).toBe('INVALID_REQUEST');
    expect(await redeemedCount()).toBe(1);
  });

  it('recovers a broadcast that was lost, by resending the same transaction', async () => {
    const evm = (method: string, params: unknown[]) => chain.publicClient.request({ method: method as never, params: params as never });
    await evm('evm_setAutomine', [false]);
    try {
      const token = hex(32);
      const accepted = await call<{ operationId: string }>('POST', '/v1/redemptions', { body: await redemption(secrets[8]!, token) });
      const row = async () => (await db()).prepare('SELECT status, tx_hash FROM operations WHERE id = ?1').bind(accepted.data.operationId).first<{ status: string; tx_hash: Hex }>();
      let sent = await row();
      for (let i = 0; i < 100 && sent?.status !== 'submitted'; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        sent = await row();
      }
      expect(sent?.status).toBe('submitted');
      // The node forgets it, as a restarted or overloaded node would.
      await evm('anvil_dropTransaction', [sent!.tx_hash]);
      await expect(chain.publicClient.getTransaction({ hash: sent!.tx_hash })).rejects.toThrow();
      await evm('evm_setAutomine', [true]);
      await drain();
      const status = await call<{ status: string; txHash: Hex }>('GET', `/v1/redemptions/${accepted.data.operationId}`, { token });
      expect(status.data).toMatchObject({ status: 'confirmed', txHash: sent!.tx_hash });
      expect(await redeemedCount()).toBe(2);
    } finally {
      await evm('evm_setAutomine', [true]);
    }
  });

  it('refuses an expired, foreign, wrong-audience or outdated capability', async () => {
    const granted = (await login(secrets[9]!)).data;
    const read = (token: string) => call('GET', '/v1/resources/handbook', { token });
    expect((await read(granted.capability)).status).toBe(200);
    const claims = decodeJwt(granted.capability);
    const sign = (key: CryptoKey | Uint8Array, change: JWTPayload) => new SignJWT({ ...claims, ...change }).setProtectedHeader({ alg: 'EdDSA', typ: 'saesame-cap+jwt' }).sign(key);
    const service = await importJWK(JSON.parse(options.bindings.CAPABILITY_SIGNING_PRIVATE_KEY!), 'EdDSA');
    const past = Math.floor(Date.now() / 1000) - 5;
    expect((await read(await sign(service, { exp: past }))).code).toBe('CAPABILITY_EXPIRED');
    expect((await read(await sign(service, { aud: 'https://elsewhere.example' }))).code).toBe('FORBIDDEN');
    expect((await read(await sign(service, { epoch: (claims.epoch as number) + 1 }))).code).toBe('STALE_ROOT');
    expect((await read(await sign(service, { rights: [] }))).code).toBe('FORBIDDEN');
    const stranger = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
    expect((await read(await sign(stranger.privateKey, {}))).code).toBe('UNAUTHORIZED');
    const [header, , signature] = granted.capability.split('.');
    const forged = Buffer.from(JSON.stringify({ ...claims, exp: (claims.exp as number) + 3600 })).toString('base64url');
    expect((await read(`${header}.${forged}.${signature}`)).code).toBe('UNAUTHORIZED');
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
    // An alias of a commitment hashes to the same leaf and would survive revoking the original.
    for (const bad of [(commitmentOf(secret) + SNARK_SCALAR_FIELD).toString(), SNARK_SCALAR_FIELD.toString(), '0']) {
      expect((await call('POST', '/v1/enrollments', { body: { invite, commitment: bad } })).code).toBe('INVALID_REQUEST');
    }
    expect((await call('POST', '/v1/enrollments', { body: { invite, commitment } })).status).toBe(201);
    // Repeating the same request (a lost answer) succeeds and changes nothing; another credential is refused.
    expect((await call('POST', '/v1/enrollments', { body: { invite, commitment } })).status).toBe(201);
    expect((await call('POST', '/v1/enrollments', { body: { invite, commitment: commitmentOf(newHolderSecret()).toString() } })).code).toBe('INVITE_INVALID');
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

  it('runs the same jobs from Cloudflare’s own timer, for copies that use it', async () => {
    const db = await stack.db();
    const { scheduled } = (await stack.mf.getWorker()) as unknown as { scheduled(event: { cron: string }): Promise<{ outcome: string }> };
    const runs = async () => (await db.prepare(`SELECT runs FROM job_runs WHERE name = 'cleanup'`).first<{ runs: number }>())!.runs;
    await db.prepare(`UPDATE job_runs SET last_started = 0, lease_until = 0`).run();
    const before = await runs();
    expect((await scheduled({ cron: '23 * * * *' })).outcome).toBe('ok');
    expect(await runs()).toBe(before + 1);
    // An unknown time does nothing.
    expect((await scheduled({ cron: '1 1 1 1 *' })).outcome).toBe('ok');
    expect(await runs()).toBe(before + 1);
    await db.prepare(`UPDATE job_runs SET last_started = 0, lease_until = 0`).run();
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
    expect(await redeemedCount()).toBe(2);
  });

  it('shows the issuer a revocation the chain never received, and publishes it again', async () => {
    type Detail = { unpublished: boolean; pending: boolean; chain: { epoch: number }; members: { revoked: number }; operations: Array<{ status: string; reason: string | null }> };
    const detail = async () => (await admin<Detail>('GET', `/gates/${gateId}`)).data;
    const before = await detail();
    expect(before.unpublished).toBe(false);
    // The budget is still spent from the previous test, so the new root is rejected.
    expect((await admin('POST', '/revocations', { gateId, commitments: [commitmentOf(secrets[10]!).toString()] })).status).toBe(202);
    await drain();
    const stuck = await detail();
    expect(stuck).toMatchObject({ unpublished: true, pending: false, chain: { epoch: before.chain.epoch } });
    expect(stuck.operations[0]).toMatchObject({ status: 'rejected', reason: 'BUDGET_EXHAUSTED' });
    // Until the root is published, the chain still admits the member.
    expect((await login(secrets[10]!)).status).toBe(200);

    await mf.setOptions(convertV4MiniflareOptions(options));
    expect((await admin('POST', '/publish', { gateId })).status).toBe(202);
    await drain();
    expect(await detail()).toMatchObject({ unpublished: false, chain: { epoch: before.chain.epoch + 1 } });
    await expect(login(secrets[10]!)).rejects.toThrow();
  });

  it('lets only the issuer replace protected text, without touching the chain', async () => {
    const epoch = (await gateView()).epoch;
    expect((await call('POST', `/v1/issuer/gates/${gateId}/resources/handbook`, { body: { body: 'x' } })).status).toBe(401);
    expect((await admin('POST', `/gates/${gateId}/resources/absent`, { body: 'x' })).status).toBe(404);
    expect((await admin('POST', `/gates/${gateId}/resources/handbook`, { body: 'Second edition.' })).status).toBe(200);
    const grant = (await login(secrets[11]!)).data;
    expect((await call<{ body: string }>('GET', '/v1/resources/handbook', { token: grant.capability })).data.body).toBe('Second edition.');
    expect((await gateView()).epoch).toBe(epoch);
  });

  it('fails closed when the chain cannot be read', async () => {
    await mf.setOptions(convertV4MiniflareOptions({ ...options, bindings: { ...options.bindings, BSC_TESTNET_RPC_URL: 'http://127.0.0.1:1' } }));
    expect((await call('GET', `/v1/gates/${gateId}`)).status).toBe(503);
    expect((await challenge()).code).toBe('CHAIN_UNAVAILABLE');
    await mf.setOptions(convertV4MiniflareOptions(options));
  });
});

describe('a redemption somebody else sends first', () => {
  it('reports confirmed, at no gas cost, when a copy of the proof lands before the relayer', async () => {
    const token = hex(32);
    const request = await redemption(secrets[11]!, token);
    // Hold the relayer while someone else sends the same calldata straight to the contract.
    await (await db()).prepare('UPDATE relayer_lanes SET expires_at = ?1').bind(Math.floor(Date.now() / 1000) + 600).run();
    const queued = await call<{ operationId: string }>('POST', '/v1/redemptions', { body: request });
    const points = request.points.map(BigInt) as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
    const sent = await chain.wallet.writeContract({ address: chain.actionGate, abi: actionGateAbi, functionName: 'redeem', args: [gateId, actionId, BigInt(request.epoch), BigInt(request.nullifier), request.ticketCommitment, points] });
    await chain.publicClient.waitForTransactionReceipt({ hash: sent });
    await (await db()).prepare('UPDATE relayer_lanes SET holder = NULL, expires_at = 0').run();
    await drain();
    const status = await call<{ status: string; reason?: string; txHash?: Hex }>('GET', `/v1/redemptions/${queued.data.operationId}`, { token });
    expect(status.data).toEqual({ operationId: queued.data.operationId, status: 'confirmed', stage: 'final' });
  });
});

describe('the relayer through the relay (RELAYER_RPC_ROUTE=mixnet)', () => {
  const RELAY_URL = 'https://relay.saesame.test/rpc';
  const RELAY_TOKEN = hex(32);
  const carried: string[] = [];
  const refused: string[] = [];
  let up = true;

  // Stands where the deployed relay stands, applying its real request policy to what viem sends,
  // then forwarding to the local chain. The Nym hop itself is proven on the deployed relay.
  let held: (() => Promise<void>) | null = null;
  let batched = 0;
  async function relay(request: Request): Promise<Response> {
    if (request.url !== RELAY_URL) return fetch(request.url, { method: request.method, headers: { 'content-type': 'application/json' }, body: await request.text() }) as never;
    if (request.headers.get('authorization') !== `Bearer ${RELAY_TOKEN}`) return new Response('unauthorized', { status: 401 }) as never;
    if (!up) return new Response('down', { status: 502 }) as never;
    if (held) {
      const hold = held;
      held = null;
      await hold();
    }
    const parsed = rpcBody.parse(await request.json());
    const requests = [parsed].flat();
    const policy = createPolicy({ relayers: [privateKeyToAccount(relayerKey as Hex).address], contracts: { registry: chain.registry, actionGate: chain.actionGate, verifier: chain.verifier } });
    for (const one of requests) {
      if (await policy.allowed(one)) continue;
      refused.push(one.method);
      return new Response('refused', { status: 403 }) as never;
    }
    carried.push(...requests.map((one) => one.method));
    if (Array.isArray(parsed)) batched += 1;
    const answer = await fetch(chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(parsed) });
    return new Response(await answer.text(), { headers: { 'content-type': 'application/json' } }) as never;
  }

  beforeAll(async () => {
    await mf.setOptions(convertV4MiniflareOptions({ ...options, outboundService: relay as never, bindings: { ...options.bindings, RELAYER_RPC_ROUTE: 'mixnet', RELAY_URL, RELAY_TOKEN } }));
    // Restarting the Worker loses what was in its local queue.
    await (await db()).prepare('UPDATE relayer_wake SET at = 0').run();
  });

  const token = hex(32);
  let operationId = '';

  it('keeps its lease short and renews it while a slow call is in flight', async () => {
    const lease = async () => (await (await db()).prepare('SELECT expires_at FROM relayer_lanes').first<{ expires_at: number }>())!.expires_at;
    let seen: { first: number; later: number; at: number } | undefined;
    held = async () => {
      const first = await lease();
      const at = Math.floor(Date.now() / 1000);
      await new Promise((r) => setTimeout(r, 17_000));
      seen = { first, later: await lease(), at };
    };
    await call('POST', '/v1/redemptions', { body: await redemption(secrets[13]!, hex(32)) });
    for (let i = 0; i < 300 && !seen; i++) await new Promise((r) => setTimeout(r, 100));
    await drain();
    // A pass stopped part way holds the others up for no longer than this.
    expect(seen!.first - seen!.at).toBeLessThanOrEqual(46);
    expect(seen!.later).toBeGreaterThan(seen!.first);
  }, 60_000);

  it('waits, and sends nothing another way, while the relay is down', async () => {
    up = false;
    const queued = await call<{ operationId: string }>('POST', '/v1/redemptions', { body: await redemption(secrets[12]!, token) });
    expect(queued.status).toBe(202);
    operationId = queued.data.operationId;
    const nonce = await chain.publicClient.getTransactionCount({ address: privateKeyToAccount(relayerKey as Hex).address });
    await expect(drain()).rejects.toThrow('did not settle');
    expect((await call<{ status: string }>('GET', `/v1/redemptions/${operationId}`, { token })).data.status).toBe('queued');
    expect(await chain.publicClient.getTransactionCount({ address: privateKeyToAccount(relayerKey as Hex).address })).toBe(nonce);
  });

  it('carries every relayer call once it is back, and records the route', async () => {
    up = true;
    await drain();
    const status = await call<{ status: string; route: string }>('GET', `/v1/redemptions/${operationId}`, { token });
    expect(status.data).toMatchObject({ status: 'confirmed', route: 'mixnet' });
    expect(refused).toEqual([]);
    expect(batched).toBeGreaterThan(0);
    for (const method of ['eth_estimateGas', 'eth_gasPrice', 'eth_getTransactionCount', 'eth_sendRawTransaction', 'eth_getTransactionReceipt', 'eth_getBlockByNumber']) {
      expect(carried, method).toContain(method);
    }
    const health = await call<{ relayerRoute: string }>('GET', '/v1/health');
    expect(health.data.relayerRoute).toBe('mixnet');
  });
});
