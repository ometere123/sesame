// Executes the real SemaphoreVerifier bytecode on BSC testnet's EVM with an eth_call state
// override. Nothing is deployed and nothing is spent; this checks BSC execution behaviour only.
// Deployed-contract verification is recorded separately after deployment.
import { writeFile } from 'node:fs/promises';
import { createPublicClient, encodeFunctionData, decodeFunctionResult, formatGwei, http, type Address } from 'viem';
import { bscTestnet } from 'viem/chains';
import { semaphoreVerifierAbi } from '../packages/contracts/generated/index.ts';
import { semaphoreVerifierRuntimeBytecode } from '../packages/contracts/generated/bytecode.ts';
import { buildGroup, commitmentOf, newHolderSecret, proveMembership, publicSignals, solidityPoints } from '../packages/proofs/src/index.ts';
import { ARTIFACTS, stopSnarkWorkers } from '../tests/integration/support/chain.ts';

const RPC = process.env.BSC_TESTNET_RPC_URL ?? 'https://bsc-testnet-rpc.publicnode.com';
const AT: Address = '0x000000000000000000000000000000000000dEaD';
const client = createPublicClient({ chain: bscTestnet, transport: http(RPC) });

const secrets = Array.from({ length: 20 }, () => newHolderSecret());
const group = buildGroup(secrets.map(commitmentOf));
const started = performance.now();
const proof = await proveMembership({ secret: secrets[3]!, group, scope: 123n, message: 456n, artifacts: ARTIFACTS });
const proveMs = Math.round(performance.now() - started);

const block = await client.getBlock({ blockTag: 'finalized' });
async function verify(root: bigint): Promise<boolean> {
  const p = solidityPoints(proof.points);
  const data = encodeFunctionData({
    abi: semaphoreVerifierAbi,
    functionName: 'verifyProof',
    args: [p.a, p.b, p.c, publicSignals(root, BigInt(proof.nullifier), 456n, 123n), 10n]
  });
  const result = await client.call({ to: AT, data, blockNumber: block.number, stateOverride: [{ address: AT, code: semaphoreVerifierRuntimeBytecode }] });
  return decodeFunctionResult({ abi: semaphoreVerifierAbi, functionName: 'verifyProof', data: result.data! });
}

const report = {
  kind: 'saesame.preflight.bsc-verifier',
  method: 'eth_call with code state override (not a deployment)',
  chainId: await client.getChainId(),
  block: block.number.toString(),
  verifierRuntimeBytes: (semaphoreVerifierRuntimeBytecode.length - 2) / 2,
  validProofAccepted: await verify(group.root),
  wrongRootAccepted: await verify(group.root + 1n),
  nodeProofMsOnDevMachine: proveMs,
  gasPriceGwei: formatGwei(await client.getGasPrice()),
  at: new Date().toISOString()
};
console.log(report);
await writeFile('evidence/public/preflight-bsc-verifier.json', JSON.stringify(report, null, 2) + '\n');
await stopSnarkWorkers();
if (report.chainId !== 97 || !report.validProofAccepted || report.wrongRootAccepted) process.exit(1);
