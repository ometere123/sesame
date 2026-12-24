/**
 * A vote is a claim whose ticket seals a choice. The claim puts keccak256(ticketSecret) on chain, once
 * per card. Here the secret is made from the choice and a random salt, so the choice is fixed when the
 * claim is made, unreadable on chain, and can be checked by anyone once both are published.
 */
import { encodeAbiParameters, keccak256, stringToHex, type Hex } from 'viem';
import { z } from 'zod';
import { bytes32 } from './primitives.ts';

const VOTE = stringToHex('SAESAME_VOTE_V1', { size: 32 });

/** The options of a question. Fixed with the group's rules on chain. */
export const choices = z.array(z.string().trim().min(1).max(80)).min(2).max(8).refine((all) => new Set(all).size === all.length, 'two options are the same');

export interface VoteTicket {
  ticketSecret: Hex;
  /** What the claim records on chain. */
  ticketCommitment: Hex;
}

/** The ticket that seals this choice. `choice` counts from 0. */
export function voteTicket(input: { gateId: Hex; actionId: Hex; choice: number; salt: Hex }): VoteTicket {
  const ticketSecret = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'bytes32' }],
      [VOTE, input.gateId, input.actionId, BigInt(input.choice), input.salt]
    )
  );
  return { ticketSecret, ticketCommitment: keccak256(ticketSecret) };
}

/** Shows what a ticket seals. Sent with the claim, so that no vote is relayed that cannot be counted. */
export const voteOpening = z.strictObject({ choice: z.number().int().min(0).max(7), salt: bytes32 });
export type VoteOpening = z.infer<typeof voteOpening>;

/** One vote as published after closing. `nullifier` finds its ticket on chain; it names nobody. */
export interface OpenVote extends VoteOpening {
  nullifier: string;
}

export interface VotesView {
  choices: string[];
  /** Unix time in seconds. */
  closesAt: number;
  /** Null until the question is closed. Then every opening the service has, ordered by nullifier. */
  votes: OpenVote[] | null;
}

/**
 * Counts again. `tickets` holds what the contract has recorded for each nullifier, and `cast` how many
 * votes it counted. A list is right when nothing in it is wrong and nothing on chain is missing from it.
 */
export function recount(input: { gateId: Hex; actionId: Hex; choices: readonly string[]; votes: readonly OpenVote[]; cast: number; ticketOf: (nullifier: string) => Hex | undefined }) {
  const counts = input.choices.map(() => 0);
  const seen = new Set<string>();
  const wrong: string[] = [];
  for (const vote of input.votes) {
    const sealed = voteTicket({ gateId: input.gateId, actionId: input.actionId, choice: vote.choice, salt: vote.salt }).ticketCommitment;
    if (seen.has(vote.nullifier) || !(vote.choice in counts) || input.ticketOf(vote.nullifier) !== sealed) wrong.push(vote.nullifier);
    else counts[vote.choice]! += 1;
    seen.add(vote.nullifier);
  }
  const good = counts.reduce((sum, n) => sum + n, 0);
  return { counts, wrong, missing: Math.max(0, input.cast - good), ok: wrong.length === 0 && good === input.cast };
}
