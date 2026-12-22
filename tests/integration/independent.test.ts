// Verification that does not rely on the Saesame service: a server checking a membership proof
// against the chain, and a contract built on SaesameGated, both with real proofs and the real
// Semaphore verifier.
import { readFileSync } from 'node:fs';
import { BaseError, ContractFunctionRevertedError, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readersChoiceAbi } from '../../packages/contracts/generated/index.ts';
import { readersChoiceBytecode } from '../../packages/contracts/generated/bytecode.ts';
import {
  commitmentOf, createIssuerClient, createPrivacyTransport, createSaesameClient, createSaesameVerifier, newHolderSecret,
  type ContractProof, type MixDriver, type SaesameClient, type SaesameVerifier
} from '../../packages/sdk/src/index.ts';
import { ARTIFACTS } from './support/chain.ts';
import { API, APP, startStack, type Stack } from './support/stack.ts';

const RPC = 'https://rpc.saesame.test';
const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const artifacts = { wasm: new Uint8Array(readFileSync(ARTIFACTS.wasm)), zkey: new Uint8Array(readFileSync(ARTIFACTS.zkey)) };
const members = Array.from({ length: 4 }, () => newHolderSecret()); // fictional

let stack: Stack;
let gateId: Hex;
let issuerAddress: Address;
let client: SaesameClient;
let verifier: SaesameVerifier;
let ballot: Address;
let ballotId: Hex;
const paths: string[] = [];

const driver: MixDriver = {
  async setup() {},
  async state() {
    return 'ready';
  },
  async disconnect() {},
  async fetch(url, init) {
    const target = new URL(url);
    if (target.origin !== API) return fetch(stack.chain.url, init);
    paths.push(target.pathname);
    return (await stack.mf.dispatchFetch(url, init as never)) as unknown as Response;
  }
};

const issuer = async () => {
  const transport = createPrivacyTransport({ allowedOrigins: [API], driver });
  await transport.connect();
  return createIssuerClient({ transport, apiUrl: API, adminToken: stack.adminToken });
};

async function revertName(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    const revert = error instanceof BaseError ? error.walk((e) => e instanceof ContractFunctionRevertedError) : null;
    return (revert as ContractFunctionRevertedError | null)?.data?.errorName ?? String(error);
  }
  return 'did-not-revert';
}

const struct = (p: ContractProof) => ({
  gateId: p.gateId,
  epoch: BigInt(p.epoch),
  nullifier: BigInt(p.nullifier),
  points: p.points.map(BigInt) as unknown as readonly [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint]
});
const vote = (p: ContractProof, choice: number) =>
  stack.chain.publicClient.simulateContract({ account: stack.chain.account, address: ballot, abi: readersChoiceAbi, functionName: 'vote', args: [struct(p), choice] });
const choiceBytes = (choice: number): Hex => `0x${choice.toString(16).padStart(64, '0')}`;
const prove = (secret: Uint8Array, choice: number) => client.presentToContract({ gateId, secret, contract: ballot, context: ballotId, payload: choiceBytes(choice) });

beforeAll(async () => {
  stack = await startStack(8966);
  issuerAddress = privateKeyToAccount(stack.issuerKey as Hex).address;
  const transport = createPrivacyTransport({ allowedOrigins: [API, RPC], driver });
  await transport.connect();
  client = createSaesameClient({
    transport,
    apiUrl: API,
    rpcUrl: RPC,
    contracts: { registry: stack.chain.registry, actionGate: stack.chain.actionGate },
    audience: APP,
    trustedIssuers: [issuerAddress],
    loadArtifacts: async () => artifacts
  });
  verifier = createSaesameVerifier({ rpcUrl: stack.chain.url, contracts: { registry: stack.chain.registry, verifier: stack.chain.verifier }, audience: APP, trustedIssuers: [issuerAddress] });
  const created = await (await issuer()).createGate({
    name: 'independent',
    title: 'Independent verification',
    audiences: [APP],
    issuerStatement: 'Synthetic test. All members are fictional.',
    resources: [],
    actions: [],
    members: members.map((s) => commitmentOf(s).toString())
  });
  gateId = created.gateId;
  await stack.drain();
  const closesAt = (await stack.chain.publicClient.getBlock()).timestamp + 86_400n;
  ballot = await stack.chain.deploy(readersChoiceAbi, readersChoiceBytecode, [stack.chain.registry, stack.chain.verifier, issuerAddress, closesAt]);
  ballotId = await stack.chain.publicClient.readContract({ address: ballot, abi: readersChoiceAbi, functionName: 'BALLOT' });
});

afterAll(async () => {
  await stack?.stop();
});

describe('a server that trusts the chain, not the service', () => {
  it('admits a member who answers its request, and asks the service nothing', async () => {
    const request = verifier.createRequest(gateId);
    paths.length = 0;
    const presentation = await client.presentMembership({ gateId, secret: members[0]!, request });
    const result = await verifier.verify(presentation, { request });
    expect(result).toMatchObject({ gateId, issuer: issuerAddress, epoch: 1 });
    // Policy and snapshot only, both checked against hashes on chain. No challenge, no verification.
    expect(paths.some((p) => p.includes('challenges') || p.includes('verify'))).toBe(false);
    const again = await client.presentMembership({ gateId, secret: members[0]! });
    expect((await verifier.verify(again)).nullifier).not.toBe(result.nullifier);
  });

  it('refuses a changed, redirected, stale or out-of-field presentation', async () => {
    const request = verifier.createRequest(gateId);
    const good = await client.presentMembership({ gateId, secret: members[1]!, request });
    await expect(verifier.verify(good, { request: verifier.createRequest(gateId) })).rejects.toMatchObject({ code: 'INVALID_CHALLENGE' });
    await expect(verifier.verify({ ...good, nonce: `0x${'11'.repeat(32)}` })).rejects.toMatchObject({ code: 'BAD_PROOF' });
    await expect(verifier.verify({ ...good, holderNonce: `0x${'22'.repeat(32)}` })).rejects.toMatchObject({ code: 'BAD_PROOF' });
    await expect(verifier.verify({ ...good, audience: 'https://other.example' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(verifier.verify({ ...good, expiresAt: good.expiresAt + 3600 })).rejects.toMatchObject({ code: 'INVALID_CHALLENGE' });
    await expect(verifier.verify({ ...good, nullifier: (BigInt(good.nullifier) + FIELD).toString() })).rejects.toMatchObject({ code: 'BAD_PROOF' });
    const narrow = createSaesameVerifier({ rpcUrl: stack.chain.url, contracts: { registry: stack.chain.registry, verifier: stack.chain.verifier }, audience: APP, trustedIssuers: [ballot] });
    await expect(narrow.verify(good, { request })).rejects.toMatchObject({ code: 'ISSUER_UNTRUSTED' });
    // The client will not make a proof for a request naming another application.
    await expect(client.presentMembership({ gateId, secret: members[1]!, request: { ...request, audience: 'https://other.example' } })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('fails closed when the chain cannot be read', async () => {
    const down = createSaesameVerifier({ rpcUrl: 'http://127.0.0.1:1', contracts: { registry: stack.chain.registry, verifier: stack.chain.verifier }, audience: APP, trustedIssuers: [issuerAddress] });
    const presentation = await client.presentMembership({ gateId, secret: members[0]! });
    await expect(down.verify(presentation)).rejects.toMatchObject({ code: 'CHAIN_UNAVAILABLE' });
  });
});

describe('a contract built on SaesameGated, with the real verifier', () => {
  let first: ContractProof;

  it('counts one vote per card, for the choice the member proved', async () => {
    first = await prove(members[0]!, 2);
    expect(await revertName(vote(first, 1))).toBe('BadProof');
    expect(await revertName(vote({ ...first, nullifier: (BigInt(first.nullifier) + FIELD).toString() }, 2))).toBe('BadProof');
    const hash = await stack.chain.wallet.writeContract((await vote(first, 2)).request);
    const receipt = await stack.chain.publicClient.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe('success');
    console.info(`measured: contract vote gas with real verifier = ${receipt.gasUsed}`);
    expect(await stack.chain.publicClient.readContract({ address: ballot, abi: readersChoiceAbi, functionName: 'tally' })).toEqual([0, 0, 1]);
    expect(await revertName(vote(first, 2))).toBe('AlreadyUsed');
    // A new proof for another choice carries the same nullifier.
    const second = await prove(members[0]!, 0);
    expect(second.nullifier).toBe(first.nullifier);
    expect(await revertName(vote(second, 0))).toBe('AlreadyUsed');
  });

  it('stops accepting a removed member, and keeps others voting', async () => {
    const before = await prove(members[3]!, 1);
    await (await issuer()).revoke(gateId, [commitmentOf(members[3]!).toString()]);
    await stack.drain();
    expect(await revertName(vote(before, 1))).toBe('StaleEpoch');
    expect(await revertName(vote({ ...before, epoch: 2 }, 1))).toBe('BadProof');
    await expect(prove(members[3]!, 1)).rejects.toMatchObject({ code: 'REVOKED' });
    expect(await revertName(vote(await prove(members[1]!, 1), 1))).toBe('did-not-revert');
  });
});
