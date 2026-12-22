/**
 * Was this redemption recorded? Reads finalized chain state only; the service is not involved.
 *
 *   pnpm exec tsx examples/check-ticket.ts <gateId> <actionId> <nullifier>
 */
import { createPublicClient, http, zeroHash, type Hex } from 'viem';
import { actionGateAbi } from '@saesame/contracts';

const ACTION_GATE = '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1';
const [gateId, actionId, nullifier] = process.argv.slice(2);
if (!gateId || !actionId || !nullifier) throw new Error('usage: check-ticket.ts <gateId> <actionId> <nullifier>');

const chain = createPublicClient({ transport: http('https://bsc-testnet-rpc.publicnode.com') });
const [action, ticket] = await Promise.all([
  chain.readContract({ address: ACTION_GATE, abi: actionGateAbi, functionName: 'getAction', args: [gateId as Hex, actionId as Hex], blockTag: 'finalized' }),
  chain.readContract({ address: ACTION_GATE, abi: actionGateAbi, functionName: 'ticketOf', args: [gateId as Hex, actionId as Hex, BigInt(nullifier)], blockTag: 'finalized' })
]);

console.log({
  redeemed: action.redeemed,
  capacity: action.capacity,
  closes: new Date(Number(action.deadline) * 1000).toISOString(),
  ticketCommitment: ticket === zeroHash ? null : ticket
});
