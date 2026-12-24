'use client';
import type { ClaimStage } from '@saesame/sdk';

const STEPS = [
  { id: 'sent', title: 'Sent', note: 'The service sends it to BNB testnet and pays the fee.' },
  { id: 'on-chain', title: 'On chain', note: 'It is in a block. For a moment that block could still be replaced.' },
  { id: 'final', title: 'Final', note: 'The block can no longer change, and this browser has read your ticket from it.' }
] as const;
const REACHED: Record<ClaimStage, number> = { waiting: 0, sent: 1, 'on-chain': 2, final: 3, refused: 0 };
const NOW: Record<ClaimStage, string> = {
  waiting: 'Waiting to be sent.',
  sent: 'Sent. Waiting for a block.',
  'on-chain': 'On chain. Waiting for it to be final.',
  final: 'Final.',
  refused: 'Refused. No ticket was made.'
};

/** The three steps between handing in a claim and having a ticket nobody can take back. */
export function ClaimProgress({ stage }: { stage: ClaimStage }) {
  const reached = REACHED[stage];
  return (
    <div className="claim" data-stage={stage}>
      <p className="sr" role="status">{NOW[stage]}</p>
      <ol className="claim__steps">
        {STEPS.map((step, i) => {
          const state = i < reached ? 'done' : stage === 'refused' ? (i === 0 ? 'failed' : 'idle') : i === reached ? 'active' : 'idle';
          return (
            <li key={step.id} data-state={state}>
              <span className="dot" aria-hidden="true">{state === 'done' ? '✓' : state === 'failed' ? '!' : i + 1}</span>
              <strong>{step.title}</strong>
              <span className="small muted">{step.note}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
