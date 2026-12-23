/**
 * Questions that every member of one group answers once. A vote is an ordinary redemption whose
 * ticket seals the answer.
 *
 * Invariants:
 *  - A vote belongs to one group and one question: both are in the proof's scope and in the ticket.
 *    Which root or epoch it was made against makes no difference, so publishing a new member list
 *    gives nobody a second vote.
 *  - Nothing is relayed unless its opening gives exactly its ticket and names one of the options.
 *  - Nobody can ask for an answer or a count before the question closes. Afterwards every opening of a
 *    finalized vote is handed out, the same list to everyone.
 *  - The options and the deadline are fixed on chain, by the policy hash and the action.
 *
 * What it does not do: the service itself can read the openings it holds before the question closes. It
 * cannot change a vote or say whose it is, and one it leaves out shows as missing in a recount.
 */
import { Hono } from 'hono';
import type { Hex } from 'viem';
import { voteTicket, type OpenVote, type Policy, type VoteOpening, type VotesView } from '@saesame/types';
import { actionState, finalizedGate, rpc } from './chain.ts';
import { ApiError, now, type Env } from './env.ts';
import { gateRecord } from './gates.ts';
import { ok, type App } from './http.ts';

export const votes = new Hono<App>();

/** Refuses a claim whose vote is missing, out of place, or not what its ticket seals. */
export function assertVote(policy: Policy, input: { gateId: Hex; actionId: Hex; ticketCommitment: Hex; vote?: VoteOpening | undefined }): void {
  const options = policy.actions.find((a) => a.id === input.actionId)?.choices;
  if (!options && !input.vote) return;
  if (!options || !input.vote || input.vote.choice >= options.length) throw new ApiError('INVALID_REQUEST');
  if (voteTicket({ gateId: input.gateId, actionId: input.actionId, ...input.vote }).ticketCommitment !== input.ticketCommitment) throw new ApiError('INVALID_REQUEST');
}

/** Goes into the same transaction as the claim. A claim that was refused may be made again. */
export const keepOpening = (env: Env, input: { gateId: string; actionId: string; nullifier: string; vote: VoteOpening }): D1PreparedStatement =>
  env.DB.prepare(`INSERT INTO votes (gate_id, action_id, nullifier, choice, salt) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO UPDATE SET choice = excluded.choice, salt = excluded.salt`).bind(
    input.gateId,
    input.actionId,
    input.nullifier,
    input.vote.choice,
    input.vote.salt
  );

votes.get('/gates/:gateId/votes/:actionId', async (c) => {
  const gateId = c.req.param('gateId') as Hex;
  const actionId = c.req.param('actionId') as Hex;
  const choices = (await gateRecord(c.env, gateId)).parsed.actions.find((a) => a.id === actionId)?.choices;
  if (!choices) throw new ApiError('NOT_FOUND');
  const client = rpc(c.env);
  const { deadline } = await actionState(c.env, client, gateId, actionId, (await finalizedGate(c.env, client, gateId)).blockNumber);
  // An unregistered action has no deadline, which is not a closed question.
  if (deadline === 0 || deadline > now()) return ok<VotesView>(c, { choices, closesAt: deadline, votes: null });
  const rows = await c.env.DB.prepare(
    `SELECT v.nullifier, v.choice, v.salt FROM votes v WHERE v.gate_id = ?1 AND v.action_id = ?2
       AND EXISTS (SELECT 1 FROM operations o WHERE o.kind = 'redeem' AND o.gate_id = v.gate_id AND o.action_id = v.action_id AND o.nullifier = v.nullifier AND o.status = 'confirmed')
     ORDER BY v.nullifier`
  )
    .bind(gateId, actionId)
    .all<OpenVote>();
  return ok<VotesView>(c, { choices, closesAt: deadline, votes: rows.results });
});
