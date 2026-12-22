// The published SDK surface against the real Worker and contracts. The Nym tunnel is replaced by an
// in-process driver: this checks protocol behaviour and the no-other-path rule, not routing.
import { readFileSync } from 'node:fs';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Claim, MixDriver, SaesameClient, StepEvent } from '../../packages/sdk/src/index.ts';
import { actionIdFor } from '../../packages/types/src/index.ts';
import { ARTIFACTS } from './support/chain.ts';
import { API, APP, startStack, type Stack } from './support/stack.ts';

// The workspace source by default. SAESAME_SDK runs the same suite against another build, such as the
// package installed from the registry (scripts/test-published-sdk.mjs).
const { createIssuerClient, createPrivacyTransport, createSaesameClient, newHolderSecret, openCredential, sealCredential, sealRecord, openRecord, commitmentOf } =
  (await import(process.env.SAESAME_SDK ?? '../../packages/sdk/src/index.ts')) as typeof import('../../packages/sdk/src/index.ts');

const RPC = 'https://rpc.saesame.test';
const artifacts = { wasm: new Uint8Array(readFileSync(ARTIFACTS.wasm)), zkey: new Uint8Array(readFileSync(ARTIFACTS.zkey)) };
const members = Array.from({ length: 5 }, () => newHolderSecret()); // fictional
const actionId = actionIdFor('sdk-seat');
const platformFetch = globalThis.fetch;

let stack: Stack;
let gateId: Hex;
let client: SaesameClient;
let outside = 0;
let tunnel = 'ready';
const seen: string[] = [];
const steps: StepEvent[] = [];

const driver: MixDriver = {
  async setup() {},
  async state() {
    return tunnel;
  },
  async disconnect() {},
  async fetch(url, init) {
    const target = new URL(url);
    seen.push(target.origin);
    if (target.origin === API) return (await stack.mf.dispatchFetch(url, init as never)) as unknown as Response;
    return platformFetch(stack.chain.url, init);
  }
};

const newClient = (overrides: Partial<Parameters<typeof createSaesameClient>[0]> = {}) =>
  createSaesameClient({
    transport: createPrivacyTransport({ allowedOrigins: [API, RPC], driver }),
    apiUrl: API,
    rpcUrl: RPC,
    contracts: { registry: stack.chain.registry, actionGate: stack.chain.actionGate },
    audience: APP,
    trustedIssuers: [privateKeyToAccount(stack.issuerKey as Hex).address],
    loadArtifacts: async () => artifacts,
    onStep: (event) => steps.push(event),
    ...overrides
  });

const issuer = async () => {
  const transport = createPrivacyTransport({ allowedOrigins: [API], driver });
  await transport.connect();
  return createIssuerClient({ transport, apiUrl: API, adminToken: stack.adminToken });
};

beforeAll(async () => {
  stack = await startStack(8954);
  client = newClient();
});

afterAll(async () => {
  globalThis.fetch = platformFetch;
  await stack?.stop();
});

describe('SDK over a single transport', () => {
  it('blocks everything until the tunnel is ready', async () => {
    await expect(client.proveAccess({ gateId: `0x${'11'.repeat(32)}`, secret: members[0]! })).rejects.toMatchObject({ code: 'TUNNEL_UNAVAILABLE' });
    expect(seen).toHaveLength(0);
    await client.connect();
  });

  it('creates a gate through the issuer client', async () => {
    const created = await (await issuer()).createGate({
      name: 'sdk-gate',
      title: 'SDK gate',
      audiences: [APP],
      issuerStatement: 'Synthetic test. All members are fictional.',
      resources: [{ id: 'sdk-note', title: 'Note', audiences: [APP], body: 'Only members read this.' }],
      actions: [{ name: 'sdk-seat', title: 'Seat', deadline: Math.floor(Date.now() / 1000) + 86_400, capacity: 3 }],
      members: members.map((s) => commitmentOf(s).toString())
    });
    gateId = created.gateId;
    await stack.drain();
    expect((await client.readGate(gateId)).epoch).toBe(1);
  });

  it('proves access and reads content without touching the platform network', async () => {
    seen.length = 0;
    steps.length = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      // The local chain stands in for the RPC behind the driver; anything else is a leak.
      if (String(input instanceof Request ? input.url : input).startsWith(stack.chain.url)) return platformFetch(input as string);
      outside += 1;
      throw new Error('clearnet fetch');
    }) as typeof fetch;
    const realFetch = globalThis.fetch;
    const originalFetch = driver.fetch;
    driver.fetch = async (url, init) => {
      globalThis.fetch = platformFetch;
      try {
        return await originalFetch(url, init);
      } finally {
        globalThis.fetch = realFetch;
      }
    };
    try {
      const access = await client.proveAccess({ gateId, secret: members[0]! });
      expect((await client.fetchResource(access, 'sdk-note')).body).toBe('Only members read this.');
    } finally {
      globalThis.fetch = platformFetch;
      driver.fetch = originalFetch;
    }
    expect(outside).toBe(0);
    expect(new Set(seen)).toEqual(new Set([RPC, API]));
    expect(new Set(steps.filter((s) => s.phase === 'done').map((s) => s.flow))).toEqual(new Set(['F1', 'F2', 'F3', 'F4', 'F5']));
  });

  it('makes unlinkable logins even when the server repeats everything it controls', async () => {
    // A server trying to link two logins: it answers every challenge request with the same challenge.
    let first: string | undefined;
    const sent: Array<{ holderNonce: string; proof: { nullifier: string; scope: string } }> = [];
    const hostile: MixDriver = {
      ...driver,
      async fetch(url, init) {
        const path = new URL(url).pathname;
        if (path === '/v1/verify') sent.push(JSON.parse(String(init?.body)));
        if (path !== '/v1/challenges') return driver.fetch(url, init);
        first ??= await (await driver.fetch(url, init)).text();
        return new Response(first, { status: 201 });
      }
    };
    const transport = createPrivacyTransport({ allowedOrigins: [API, RPC], driver: hostile });
    await transport.connect();
    const victim = newClient({ transport });
    await victim.proveAccess({ gateId, secret: members[0]! });
    await expect(victim.proveAccess({ gateId, secret: members[0]! })).rejects.toMatchObject({ code: 'CHALLENGE_USED' });
    expect(sent).toHaveLength(2);
    expect(sent[0]!.holderNonce).toMatch(/^0x[0-9a-f]{64}$/);
    expect(sent[1]!.holderNonce).not.toBe(sent[0]!.holderNonce);
    expect(sent[1]!.proof.scope).not.toBe(sent[0]!.proof.scope);
    expect(sent[1]!.proof.nullifier).not.toBe(sent[0]!.proof.nullifier);
  });

  it('asks its own host for the circuit before any proof, never while proving', async () => {
    let asked = 0;
    const load = async () => (asked++, artifacts);
    const early = newClient({ loadArtifacts: load });
    await early.prepare();
    expect(asked).toBe(1);
    await early.connect();
    await early.proveAccess({ gateId, secret: members[0]! });
    expect(asked).toBe(1);
    // An application that never calls prepare still asks at connection, not at the proof.
    const late = newClient({ loadArtifacts: load });
    await late.connect();
    expect(asked).toBe(2);
    await late.proveAccess({ gateId, secret: members[0]! });
    expect(asked).toBe(2);
  });

  it('refuses an issuer it was not told to trust, and a tampered circuit', async () => {
    const stranger = newClient({ trustedIssuers: [`0x${'22'.repeat(20)}`] });
    await stranger.connect();
    await expect(stranger.proveAccess({ gateId, secret: members[0]! })).rejects.toMatchObject({ code: 'ISSUER_UNTRUSTED' });
    const tampered = newClient({ loadArtifacts: async () => ({ wasm: artifacts.wasm, zkey: artifacts.zkey.slice(0, -1) }) });
    await tampered.connect();
    await expect(tampered.proveAccess({ gateId, secret: members[0]! })).rejects.toMatchObject({ code: 'ARTIFACT_MISMATCH' });
  });

  it('enrols a new holder by invitation', async () => {
    const newcomer = newHolderSecret();
    const admin = await issuer();
    const [invite] = await admin.createInvites(gateId, 1);
    await expect(client.proveAccess({ gateId, secret: newcomer })).rejects.toMatchObject({ code: 'REVOKED' });
    await client.enroll({ invite: invite!, secret: newcomer });
    await admin.publish(gateId);
    await stack.drain();
    expect((await client.proveAccess({ gateId, secret: newcomer })).resources.map((r) => r.id)).toEqual(['sdk-note']);
  });

  it('redeems one ticket per member and confirms it from chain state', async () => {
    const claim: Claim = await client.prepareClaim({ gateId, actionId, secret: members[1]! });
    const submitted = await client.submitClaim(claim);
    expect((await client.submitClaim(claim)).operationId).toBe(submitted.operationId);
    await stack.drain();
    expect((await client.getRedemptionStatus(submitted)).status).toBe('confirmed');
    expect(await client.isTicketOnChain(submitted)).toBe(true);
    const again = await client.prepareClaim({ gateId, actionId, secret: members[1]! });
    expect(again.nullifier).toBe(claim.nullifier);
    await expect(client.submitClaim(again)).rejects.toMatchObject({ code: 'NULLIFIER_USED' });
    expect((await client.readAction(gateId, actionId)).redeemed).toBe(1);
  });

  it('cuts off a revoked member, including an already issued capability', async () => {
    const before = await client.proveAccess({ gateId, secret: members[2]! });
    await (await issuer()).revoke(gateId, [commitmentOf(members[2]!).toString()]);
    await stack.drain();
    await expect(client.fetchResource(before, 'sdk-note')).rejects.toMatchObject({ name: 'SaesameError' });
    await expect(client.proveAccess({ gateId, secret: members[2]! })).rejects.toMatchObject({ code: 'REVOKED' });
    await expect(client.proveAccess({ gateId, secret: members[0]! })).resolves.toBeDefined();
  });

  it('fails closed when the tunnel drops', async () => {
    seen.length = 0;
    tunnel = 'failed';
    await expect(client.proveAccess({ gateId, secret: members[0]! })).rejects.toMatchObject({ code: 'TUNNEL_UNAVAILABLE' });
    expect(seen).toHaveLength(0);
    tunnel = 'ready';
  });

  it('seals a credential that only the passphrase opens', async () => {
    const sealed = await sealCredential(members[0]!, 'correct horse battery');
    expect(JSON.stringify(sealed)).not.toContain(Buffer.from(members[0]!).toString('base64'));
    expect(await openCredential(JSON.stringify(sealed), 'correct horse battery')).toEqual(members[0]!);
    await expect(openCredential(sealed, 'wrong passphrase')).rejects.toMatchObject({ code: 'BAD_PASSPHRASE' });
    await expect(openCredential({ ...sealed, commitment: '1' }, 'correct horse battery')).rejects.toMatchObject({ code: 'BAD_PASSPHRASE' });
  });

  it('seals a receipt that only the credential that made it opens', async () => {
    const receipt = { ticketSecret: `0x${'ab'.repeat(32)}`, status: 'queued' };
    const sealed = await sealRecord(members[0]!, receipt);
    expect(JSON.stringify(sealed)).not.toContain(receipt.ticketSecret);
    expect(await openRecord(members[0]!, sealed)).toEqual(receipt);
    await expect(openRecord(members[1]!, sealed)).rejects.toMatchObject({ code: 'BAD_PASSPHRASE' });
    await expect(openRecord(members[0]!, { ...sealed, owner: '1' })).rejects.toMatchObject({ code: 'BAD_PASSPHRASE' });
  });
});
