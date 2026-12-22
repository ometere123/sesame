/**
 * Audit a gate without trusting the service: compare what it serves with what the chain holds.
 *
 *   pnpm exec tsx examples/audit-gate.ts <gateId>
 *
 * This is an auditor's tool and connects directly, so the service and RPC see your address.
 * A holder's application must use the SDK, which routes the same reads through Nym.
 */
import { createPublicClient, http, type Hex } from 'viem';
import { gateRegistryAbi } from '@saesame/contracts';
import { documentHash, verifySnapshot } from '@saesame/sdk';

const API = 'https://saesame-api.delealufejoel.workers.dev';
const RPC = 'https://bsc-testnet-rpc.publicnode.com';
const REGISTRY = '0x74055543c6feb299eec7a2c9e730eddf72d7eba8';

const gateId = process.argv[2] as Hex;
if (!/^0x[0-9a-f]{64}$/.test(gateId ?? '')) throw new Error('usage: audit-gate.ts <gateId>');

const chain = createPublicClient({ transport: http(RPC) });
const block = await chain.getBlock({ blockTag: 'finalized' });
const gate = await chain.readContract({ address: REGISTRY, abi: gateRegistryAbi, functionName: 'getGate', args: [gateId], blockNumber: block.number });

const view = (await (await fetch(`${API}/v1/gates/${gateId}`)).json()) as { data: { policy: string } };
const snapshot = await (await fetch(`${API}/v1/gates/${gateId}/snapshots/${gate.epoch}`)).text();

// Throws if the bytes do not hash to the anchored value or rebuild a different root.
const { group } = verifySnapshot(snapshot, {
  registry: REGISTRY,
  gateId,
  epoch: Number(gate.epoch),
  root: gate.root,
  snapshotHash: gate.snapshotHash
});

const policyMatches = documentHash(view.data.policy) === gate.policyHash;
console.log({
  finalizedBlock: block.number,
  issuer: gate.issuer,
  epoch: Number(gate.epoch),
  paused: gate.paused,
  leaves: group.members.length,
  revokedLeaves: group.members.filter((m) => m === 0n).length,
  snapshotMatchesChain: true,
  policyMatchesChain: policyMatches
});
process.exitCode = policyMatches ? 0 : 1;
