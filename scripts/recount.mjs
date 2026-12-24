#!/usr/bin/env node
/**
 * Counts the votes of a closed question again, from the chain. For anybody, member or not.
 *
 *   node --import tsx scripts/recount.mjs <group> <question> [--from-block N]
 *   node --import tsx scripts/recount.mjs <group> <question> --votes votes.json
 *
 * Reads the published answers from the service, or from a file, and the ticket of every vote from the
 * contract. Exit code 0 only if nothing is wrong and nothing is missing. With --from-block it also
 * names the votes on chain that nobody opened. It sends nothing about the person who runs it, but it
 * uses the ordinary connection of this machine, not Nym.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createPublicClient, http, parseAbiItem } from 'viem';
import { actionGateAbi } from '@saesame/contracts';
import { recount } from '@saesame/types';

const deployment = JSON.parse(readFileSync(new URL('../deployments/bsc-testnet.json', import.meta.url), 'utf8'));
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    votes: { type: 'string' },
    'from-block': { type: 'string' },
    api: { type: 'string', default: 'https://saesame-api.delealufejoel.workers.dev' },
    rpc: { type: 'string', default: 'https://bsc-testnet-rpc.publicnode.com' },
    contract: { type: 'string', default: deployment.contracts.ActionGate.address }
  }
});
const [gateId, actionId] = positionals;
if (!/^0x[0-9a-f]{64}$/.test(gateId ?? '') || !/^0x[0-9a-f]{64}$/.test(actionId ?? '')) {
  console.error('usage: recount.mjs <group> <question> [--votes file] [--from-block N]');
  process.exit(2);
}

async function published() {
  if (values.votes) return JSON.parse(readFileSync(values.votes, 'utf8'));
  const response = await fetch(`${values.api}/v1/gates/${gateId}/votes/${actionId}`);
  const answer = await response.json();
  if (!response.ok) throw new Error(`the service answered ${answer.error?.code ?? response.status}`);
  return answer.data ?? answer;
}

const chain = createPublicClient({ transport: http(values.rpc) });
const block = await chain.getBlock({ blockTag: 'finalized' });
const at = (functionName, args) => chain.readContract({ address: values.contract, abi: actionGateAbi, functionName, args, blockNumber: block.number });
const { choices, votes } = await published();
if (!votes) {
  console.log('The question is still open, so no answers are published yet.');
  process.exit(3);
}
const action = await at('getAction', [gateId, actionId]);
const tickets = new Map();
for (let i = 0; i < votes.length; i += 10) {
  await Promise.all(votes.slice(i, i + 10).map(async (v) => tickets.set(v.nullifier, await at('ticketOf', [gateId, actionId, BigInt(v.nullifier)]))));
}
const result = recount({ gateId, actionId, choices, votes, cast: action.redeemed, ticketOf: (n) => tickets.get(n) });

console.log(`block ${block.number}: ${action.redeemed} votes on chain, ${votes.length} published`);
choices.forEach((choice, i) => console.log(`${String(result.counts[i]).padStart(6)}  ${choice}`));
for (const nullifier of result.wrong) console.log(`WRONG    ${nullifier}`);
if (result.missing) {
  console.log(`MISSING  ${result.missing} on chain without a valid answer`);
  if (values['from-block']) {
    const good = new Set(votes.map((v) => v.nullifier).filter((n) => !result.wrong.includes(n)));
    const event = parseAbiItem('event Redeemed(bytes32 indexed gateId, bytes32 indexed actionId, uint256 indexed nullifier, bytes32 ticketCommitment, uint64 epoch)');
    // Public nodes answer only for a limited range at a time.
    for (let from = BigInt(values['from-block']); from <= block.number; from += 5000n) {
      const to = from + 4999n < block.number ? from + 4999n : block.number;
      for (const log of await chain.getLogs({ address: values.contract, event, args: { gateId, actionId }, fromBlock: from, toBlock: to })) {
        if (!good.has(String(log.args.nullifier))) console.log(`MISSING  ${log.args.nullifier}  in transaction ${log.transactionHash}`);
      }
    }
  }
}
console.log(result.ok ? 'The published count is right.' : 'The published count is NOT right.');
process.exit(result.ok ? 0 : 1);
