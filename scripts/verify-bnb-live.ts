/**
 * Checks the deployed contracts on BNB Smart Chain testnet and how they behave, spending nothing:
 * every call here is a read or a simulation (eth_call). It signs and sends no transaction.
 *
 *   tsx scripts/verify-bnb-live.ts            writes evidence/public/bnb-live.json
 *
 * The refusals are asked of a real redemption: the ticket of the latest recorded live journey.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { BaseError, ContractFunctionRevertedError, createPublicClient, http, keccak256, parseEventLogs, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';
import { actionGateAbi, gateRegistryAbi, semaphoreVerifierAbi } from '../packages/contracts/generated/index.ts';
import { buildGroup, commitmentOf, newHolderSecret, proveMembership, publicSignals, solidityPoints } from '../packages/proofs/src/index.ts';
import { ARTIFACTS, stopSnarkWorkers } from '../tests/integration/support/chain.ts';

const RPC = process.env.BSC_TESTNET_RPC_URL ?? 'https://bsc-testnet-rpc.publicnode.com';
const client = createPublicClient({ chain: bscTestnet, transport: http(RPC, { retryCount: 4, retryDelay: 500 }) });
const deployment = (JSON.parse(await readFile('deployments/bsc-testnet.json', 'utf8')) as { contracts: Record<string, { address: Address; codeHash: Hex; txHash: Hex }> }).contracts;
const registry = deployment.GateRegistry!.address;
const actionGate = deployment.ActionGate!.address;
const verifier = deployment.SemaphoreVerifier!.address;

const checks: Array<{ name: string; expected: string; observed: string; ok: boolean }> = [];
function check(name: string, expected: string, observed: string): void {
  const ok = expected.toLowerCase() === observed.toLowerCase();
  checks.push({ name, expected, observed, ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${observed}`);
}

/** The name of the custom error a simulated call reverts with, or 'accepted'. */
async function outcome(call: () => Promise<unknown>): Promise<string> {
  try {
    await call();
    return 'accepted';
  } catch (error) {
    const reverted = error instanceof BaseError ? error.walk((e) => e instanceof ContractFunctionRevertedError) : null;
    if (reverted instanceof ContractFunctionRevertedError) return reverted.data?.errorName ?? reverted.reason ?? 'reverted';
    throw error;
  }
}

check('the RPC is BNB testnet, chain 97', '97', String(await client.getChainId()));
for (const [name, record] of Object.entries(deployment)) {
  check(`${name} code matches the deployment record`, record.codeHash, keccak256((await client.getCode({ address: record.address }))!));
  const receipt = await client.getTransactionReceipt({ hash: record.txHash }).catch(() => null);
  if (receipt) check(`${name} deployment transaction`, `success ${record.address}`, `${receipt.status} ${receipt.contractAddress}`);
}
check('ActionGate reads this registry', registry, await client.readContract({ address: actionGate, abi: actionGateAbi, functionName: 'registry' }));
check('ActionGate uses this verifier', verifier, await client.readContract({ address: actionGate, abi: actionGateAbi, functionName: 'verifier' }));

// A fresh proof against the deployed verifier, and the same proof with one signal changed.
const secrets = Array.from({ length: 20 }, () => newHolderSecret());
const group = buildGroup(secrets.map(commitmentOf));
const proof = await proveMembership({ secret: secrets[3]!, group, scope: 123n, message: 456n, artifacts: ARTIFACTS });
const points = solidityPoints(proof.points);
const verify = (message: bigint) =>
  client.readContract({ address: verifier, abi: semaphoreVerifierAbi, functionName: 'verifyProof', args: [points.a, points.b, points.c, publicSignals(group.root, BigInt(proof.nullifier), message, 123n), 10n], blockTag: 'finalized' });
check('deployed verifier accepts a fresh proof', 'true', String(await verify(456n)));
check('deployed verifier refuses it for another message', 'false', String(await verify(457n)));

// A real redemption from the latest recorded journey.
const journey = JSON.parse(await readFile('evidence/public/e2e-consumer.json', 'utf8')) as { ticketTx: string | null };
const ticketTx = /0x[0-9a-f]{64}/i.exec(journey.ticketTx ?? '')?.[0] as Hex | undefined;
if (!ticketTx) throw new Error('evidence/public/e2e-consumer.json records no ticket transaction');
const receipt = await client.getTransactionReceipt({ hash: ticketTx });
const [event] = parseEventLogs({ abi: actionGateAbi, logs: receipt.logs, eventName: 'Redeemed' });
if (!event) throw new Error('that transaction has no Redeemed event');
const { gateId, actionId, nullifier, ticketCommitment } = event.args;
check('the ticket is recorded on chain', ticketCommitment, await client.readContract({ address: actionGate, abi: actionGateAbi, functionName: 'ticketOf', args: [gateId, actionId, nullifier], blockTag: 'finalized' }));
const gate = await client.readContract({ address: registry, abi: gateRegistryAbi, functionName: 'getGate', args: [gateId], blockTag: 'finalized' });

const someone = privateKeyToAccount(generatePrivateKey()).address;
const zero = [0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n] as const;
const redeem = (epoch: bigint, used: bigint) =>
  outcome(() => client.simulateContract({ account: someone, address: actionGate, abi: actionGateAbi, functionName: 'redeem', args: [gateId, actionId, epoch, used, ticketCommitment, zero] }));
check('redeeming again with the same nullifier is refused', 'AlreadyRedeemed', await redeem(gate.epoch, nullifier));
check('a proof for an older membership list is refused', 'StaleEpoch', await redeem(gate.epoch - 1n, nullifier + 1n));
check('a redemption without a valid proof is refused', 'BadProof', await redeem(gate.epoch, nullifier + 1n));
check(
  'a new membership root without the issuer’s signature is refused',
  'NotIssuer',
  await outcome(() => client.simulateContract({ account: someone, address: registry, abi: gateRegistryAbi, functionName: 'advanceRoot', args: [gateId, gate.root, gate.epoch, gate.root + 1n, gate.snapshotHash, '0x'] }))
);
check('a gate that does not exist is refused', 'UnknownGate', await outcome(() => client.readContract({ address: registry, abi: gateRegistryAbi, functionName: 'getGate', args: [`0x${'11'.repeat(32)}`] })));

const failed = checks.filter((c) => !c.ok).length;
await writeFile(
  'evidence/public/bnb-live.json',
  `${JSON.stringify({ kind: 'saesame.bnb.live', observedAt: new Date().toISOString(), chainId: 97, rpc: new URL(RPC).host, method: 'eth_call and reads only; no transaction was sent', contracts: { registry, actionGate, verifier }, redemption: { txHash: ticketTx, block: receipt.blockNumber.toString(), gateId, actionId, epochNow: Number(gate.epoch) }, checks, passed: checks.length - failed, failed }, null, 2)}\n`
);
console.log(`${checks.length - failed}/${checks.length} checks passed`);
await stopSnarkWorkers();
process.exit(failed ? 1 : 0);
