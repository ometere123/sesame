// Real Semaphore proofs against the real verifier contract on a local chain.
// Covers CR-02, CR-03, CR-05, CR-06, CR-11, CR-13, CR-17, CR-18, CR-19.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ContractFunctionRevertedError, BaseError, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { actionGateAbi, gateRegistryAbi, semaphoreVerifierAbi } from '../../packages/contracts/generated/index.ts';
import { buildGroup, commitmentOf, newHolderSecret, proveMembership, publicSignals, solidityPoints, verifySnapshot, ProofError } from '../../packages/proofs/src/index.ts';
import {
  actionGateDomain, actionGateTypes, actionIdFor, documentHash, encodeSnapshot, gateIdFor, gateSaltFor, loginMessage, loginScope,
  redeemMessage, redeemScope, registryDomain, registryTypes, type LoginContext, type MembershipProof
} from '../../packages/types/src/index.ts';
import { ARTIFACTS, startChain, stopSnarkWorkers, type LocalChain } from './support/chain.ts';

let chain: LocalChain;
const issuer = privateKeyToAccount(generatePrivateKey()); // holds no funds; signs only
const salt = gateSaltFor('portal');
const gateId = gateIdFor(issuer.address, salt);
const actionId = actionIdFor('workshop');
const ticket: Hex = `0x${'11'.repeat(32)}`;
const policyHash = documentHash('policy');

const secrets = Array.from({ length: 20 }, () => newHolderSecret()); // fictional members
let members = secrets.map(commitmentOf);
let epoch = 1;
let deadline = 0;

const snapshotOf = () => encodeSnapshot({ registry: chain.registry, gateId, epoch, members });

async function revertName(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    const revert = error instanceof BaseError ? error.walk((e) => e instanceof ContractFunctionRevertedError) : null;
    return (revert as ContractFunctionRevertedError | null)?.data?.errorName ?? String(error);
  }
  return 'did-not-revert';
}

const write = async (params: Parameters<LocalChain['wallet']['writeContract']>[0]) => {
  const hash = await chain.wallet.writeContract(params);
  return chain.publicClient.waitForTransactionReceipt({ hash });
};

async function redeemCall(proof: MembershipProof, atEpoch: number, ticketCommitment: Hex) {
  const { request } = await chain.publicClient.simulateContract({
    account: chain.account,
    address: chain.actionGate,
    abi: actionGateAbi,
    functionName: 'redeem',
    args: [gateId, actionId, BigInt(atEpoch), BigInt(proof.nullifier), ticketCommitment, solidityPoints(proof.points).all]
  });
  return request;
}

async function proveRedeem(secret: Uint8Array, ticketCommitment: Hex = ticket) {
  const group = buildGroup(members);
  const context = { chainId: 97, actionGate: chain.actionGate, gateId, actionId, epoch, root: group.root, ticketCommitment, deadline };
  return proveMembership({ secret, group, scope: redeemScope(context), message: redeemMessage(context), artifacts: ARTIFACTS });
}

async function verifyLogin(context: LoginContext, proof: MembershipProof): Promise<boolean> {
  const p = solidityPoints(proof.points);
  return chain.publicClient.readContract({
    address: chain.verifier,
    abi: semaphoreVerifierAbi,
    functionName: 'verifyProof',
    args: [p.a, p.b, p.c, publicSignals(context.root, BigInt(proof.nullifier), loginMessage(context), loginScope(context)), 10n]
  });
}

async function revoke(index: number) {
  const oldRoot = buildGroup(members).root;
  members = members.map((m, i) => (i === index ? 0n : m));
  const nextRoot = buildGroup(members).root;
  const expectedEpoch = epoch;
  epoch += 1;
  const snapshotHash = documentHash(snapshotOf());
  const gate = await chain.publicClient.readContract({ address: chain.registry, abi: gateRegistryAbi, functionName: 'getGate', args: [gateId] });
  const signature = await issuer.signTypedData({
    domain: registryDomain(chain.registry, 97),
    types: registryTypes,
    primaryType: 'AdvanceRoot',
    message: { gateId, expectedOldRoot: oldRoot, expectedEpoch: BigInt(expectedEpoch), nextRoot, nextSnapshotHash: snapshotHash, nonce: gate.nonce }
  });
  return write({ address: chain.registry, abi: gateRegistryAbi, functionName: 'advanceRoot', args: [gateId, oldRoot, BigInt(expectedEpoch), nextRoot, snapshotHash, signature] });
}

beforeAll(async () => {
  chain = await startChain(8611);
  const root = buildGroup(members).root;
  const snapshotHash = documentHash(snapshotOf());
  const createSignature = await issuer.signTypedData({
    domain: registryDomain(chain.registry, 97),
    types: registryTypes,
    primaryType: 'CreateGate',
    message: { salt, root, snapshotHash, policyHash }
  });
  await write({ address: chain.registry, abi: gateRegistryAbi, functionName: 'createGate', args: [issuer.address, salt, root, snapshotHash, policyHash, createSignature] });
  deadline = Number((await chain.publicClient.getBlock()).timestamp) + 3600;
  const actionSignature = await issuer.signTypedData({
    domain: actionGateDomain(chain.actionGate, 97),
    types: actionGateTypes,
    primaryType: 'RegisterAction',
    message: { gateId, actionId, deadline: BigInt(deadline), capacity: 50 }
  });
  await write({ address: chain.actionGate, abi: actionGateAbi, functionName: 'registerAction', args: [gateId, actionId, BigInt(deadline), 50, actionSignature] });
});

afterAll(async () => {
  chain?.stop();
  await stopSnarkWorkers();
});

describe('login proofs verified by eth_call', () => {
  const context = (nonceByte: string): LoginContext => ({
    chainId: 97, registry: chain.registry, gateId, epoch, root: buildGroup(members).root,
    challengeId: `0x${'aa'.repeat(32)}`, nonce: `0x${nonceByte.repeat(32)}`, holderNonce: `0x${'cc'.repeat(32)}`, audience: 'https://app.example', expiresAt: 2_000_000_000
  });
  const prove = (c: LoginContext, secret: Uint8Array) =>
    proveMembership({ secret, group: buildGroup(members), scope: loginScope(c), message: loginMessage(c), artifacts: ARTIFACTS });

  it('accepts a member and gives unlinkable nullifiers across challenges', async () => {
    const first = context('01');
    const second = context('02');
    const a = await prove(first, secrets[0]!);
    const b = await prove(second, secrets[0]!);
    expect(await verifyLogin(first, a)).toBe(true);
    expect(await verifyLogin(second, b)).toBe(true);
    expect(a.nullifier).not.toBe(b.nullifier);
  });

  it('keeps logins unlinkable even when the server repeats every value it chooses', async () => {
    // The same challenge in every field the server controls; only the holder's randomness differs.
    const first: LoginContext = { ...context('01'), holderNonce: `0x${'d1'.repeat(32)}` };
    const second: LoginContext = { ...context('01'), holderNonce: `0x${'d2'.repeat(32)}` };
    const a = await prove(first, secrets[0]!);
    const b = await prove(second, secrets[0]!);
    expect(await verifyLogin(first, a)).toBe(true);
    expect(await verifyLogin(second, b)).toBe(true);
    expect(loginScope(first)).not.toBe(loginScope(second));
    expect(a.nullifier).not.toBe(b.nullifier);
    // Altering the randomness after proving breaks the proof.
    expect(await verifyLogin(second, a)).toBe(false);
    expect(await verifyLogin({ ...first, holderNonce: `0x${'d3'.repeat(32)}` }, a)).toBe(false);
  });

  it('rejects tampered points and any change to the bound context', async () => {
    const c = context('03');
    const proof = await prove(c, secrets[1]!);
    expect(await verifyLogin(c, proof)).toBe(true);
    const points = [...proof.points] as MembershipProof['points'];
    points[0] = (BigInt(points[0]) + 1n).toString();
    expect(await verifyLogin(c, { ...proof, points }).catch(() => false)).toBe(false);
    const changes: Array<Partial<LoginContext>> = [
      { audience: 'https://other.example' },
      { chainId: 56 },
      { gateId: `0x${'bb'.repeat(32)}` },
      { registry: chain.actionGate },
      { challengeId: `0x${'cc'.repeat(32)}` },
      { nonce: `0x${'dd'.repeat(32)}` },
      { epoch: c.epoch + 1 },
      { expiresAt: c.expiresAt + 1 },
      { root: c.root + 1n }
    ];
    for (const change of changes) expect(await verifyLogin({ ...c, ...change }, proof), JSON.stringify(Object.keys(change))).toBe(false);
  });

  it('refuses a non-member before proving', async () => {
    await expect(prove(context('04'), newHolderSecret())).rejects.toMatchObject({ code: 'REVOKED' });
  });
});

describe('one-use redemption with real proofs', () => {
  let first: MembershipProof;

  it('matches the contract scope and message encodings', async () => {
    const base = { chainId: 97, actionGate: chain.actionGate, gateId, actionId };
    const root = buildGroup(members).root;
    const onchainScope = await chain.publicClient.readContract({ address: chain.actionGate, abi: actionGateAbi, functionName: 'scopeFor', args: [gateId, actionId] });
    const onchainMessage = await chain.publicClient.readContract({ address: chain.actionGate, abi: actionGateAbi, functionName: 'messageFor', args: [gateId, actionId, BigInt(epoch), root, ticket, BigInt(deadline)] });
    expect(onchainScope).toBe(redeemScope(base));
    expect(onchainMessage).toBe(redeemMessage({ ...base, epoch, root, ticketCommitment: ticket, deadline }));
  });

  it('rejects a mutated ticket, then redeems exactly once', async () => {
    first = await proveRedeem(secrets[0]!);
    expect(await revertName(redeemCall(first, epoch, `0x${'22'.repeat(32)}`))).toBe('BadProof');
    const receipt = await write(await redeemCall(first, epoch, ticket));
    expect(receipt.status).toBe('success');
    console.info(`measured: redeem gas with real verifier = ${receipt.gasUsed}`);
    expect(await revertName(redeemCall(first, epoch, ticket))).toBe('AlreadyRedeemed');
  });

  it('after rotation: stale proof fails, the same credential keeps its nullifier and stays spent', async () => {
    const stale = await proveRedeem(secrets[2]!);
    await revoke(5);
    expect(await revertName(redeemCall(stale, epoch - 1, ticket))).toBe('StaleEpoch');
    expect(await revertName(redeemCall(stale, epoch, ticket))).toBe('BadProof');

    const again = await proveRedeem(secrets[0]!, `0x${'33'.repeat(32)}`);
    expect(again.nullifier).toBe(first.nullifier);
    expect(await revertName(redeemCall(again, epoch, `0x${'33'.repeat(32)}`))).toBe('AlreadyRedeemed');

    const fresh = await proveRedeem(secrets[2]!);
    expect((await write(await redeemCall(fresh, epoch, ticket))).status).toBe('success');
  });

  it('revoked member cannot prove against the new group, and an old-root proof is rejected', async () => {
    const beforeRevocation = await proveRedeem(secrets[7]!);
    const atEpoch = epoch;
    await revoke(7);
    await expect(proveRedeem(secrets[7]!)).rejects.toBeInstanceOf(ProofError);
    expect(await revertName(redeemCall(beforeRevocation, atEpoch, ticket))).toBe('StaleEpoch');
    expect(await revertName(redeemCall(beforeRevocation, epoch, ticket))).toBe('BadProof');
  });

  it('two competing submissions of one proof spend once', async () => {
    const proof = await proveRedeem(secrets[9]!);
    const request = await redeemCall(proof, epoch, ticket);
    const nonce = await chain.publicClient.getTransactionCount({ address: chain.account.address });
    const hashes = await Promise.all([0, 1].map((i) => chain.wallet.writeContract({ ...request, gas: 600_000n, nonce: nonce + i })));
    const receipts = await Promise.all(hashes.map((hash) => chain.publicClient.waitForTransactionReceipt({ hash })));
    expect(receipts.map((r) => r.status).sort()).toEqual(['reverted', 'success']);
  });
});

describe('snapshot verification (CR-20, CR-21)', () => {
  const trusted = () => ({ registry: chain.registry, gateId, epoch, root: buildGroup(members).root, snapshotHash: documentHash(snapshotOf()) });

  it('rebuilds the anchored root from the whole group, tombstones included', () => {
    expect(verifySnapshot(snapshotOf(), trusted()).group.root).toBe(buildGroup(members).root);
  });

  it('fails closed on wrong, truncated, oversized or re-encoded bytes', () => {
    const text = snapshotOf();
    const state = trusted();
    for (const bad of [text.slice(0, -5), text + ' ', text.replace(String(members[0]), '1'), 'x'.repeat(200_000)]) {
      expect(() => verifySnapshot(bad, state)).toThrow(ProofError);
    }
    expect(() => verifySnapshot(text, { ...state, root: state.root + 1n })).toThrow(/root/);
    expect(() => verifySnapshot(text, { ...state, epoch: state.epoch + 1 })).toThrow(ProofError);
  });
});
