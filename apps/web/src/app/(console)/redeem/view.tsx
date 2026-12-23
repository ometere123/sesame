'use client';
import type { ClaimStage, GateInfo } from '@saesame/sdk';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RequireTunnel } from '@/components/connection';
import { ClaimProgress } from '@/components/claim-progress';
import { CredentialPanel } from '@/components/credential';
import { GatePicker, GateSummary, useGate } from '@/components/gate';
import { Question } from '@/components/question';
import { Sequence, type Stage } from '@/components/sequence';
import { Button, Empty, ExplorerLink, Failure, Hash, Notice, PageHead, Status } from '@/components/ui';
import { explain } from '@/lib/errors';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import type { StoredClaim } from '@/lib/storage';
import { operationLabel } from '@/components/operations';

const STAGES: Stage[] = [
  { id: 'Read gate root from BNB testnet', title: 'Read the group and the places left', note: 'Both come from the chain, not from the service' },
  { id: 'Download the whole group snapshot', title: 'Download the whole member list', note: 'Everybody downloads the same one' },
  { id: 'local-proof', title: 'Make a proof for this ticket', note: 'Good for this ticket only, and for your answer if it is a question, so nobody can take it over' },
  { id: 'Submit the redemption', title: 'Hand it in', note: 'You need no wallet and pay nothing' }
];

interface ActionRow {
  id: `0x${string}`;
  title: string;
  deadline: number;
  capacity: number;
  redeemed: number;
  /** The options, if this is a question. */
  choices?: string[] | undefined;
}

const FINAL = new Set(['confirmed', 'rejected']);
const REFUSED = new Set(['NULLIFIER_USED', 'STALE_ROOT', 'GATE_PAUSED', 'ACTION_CLOSED', 'CAPACITY_REACHED', 'BAD_PROOF', 'INVALID_REQUEST', 'NOT_FOUND', 'RATE_LIMITED', 'CHAIN_UNAVAILABLE']);

function Receipt({ entry }: { entry: StoredClaim }) {
  const { withClient, receipts, tunnelUp } = useRuntime();
  const current = useRef(entry);
  current.current = entry;

  const pending = !FINAL.has(entry.status ?? '');
  const { operationId } = entry.claim;
  const { run, busy, error } = useTask(
    useCallback(
      async (signal?: AbortSignal) => {
        let { claim } = current.current;
        if (!claim.operationId) {
          // The page was closed between saving and submitting: submitting again is safe.
          const submitted = await withClient((client) => client.submitClaim(claim));
          claim = submitted;
          receipts.update(claim.statusToken, { claim, status: submitted.status });
        }
        await withClient((client) =>
          client.followClaim(claim, {
            ...(signal ? { signal } : {}),
            // Written down at every step, so that a page opened later goes on from there.
            onChange: (at) => receipts.update(claim.statusToken, { stage: at.stage, txHash: at.txHash, reason: at.reason, onChain: at.onChain, ...(at.stage === 'final' || at.stage === 'refused' ? { status: at.status } : {}) })
          })
        ).catch((error) => {
          if (!signal?.aborted) throw error;
        });
      },
      [receipts, withClient]
    )
  );
  useEffect(() => {
    if (!pending || !tunnelUp || !operationId) return;
    const stop = new AbortController();
    void run(stop.signal);
    return () => stop.abort(new DOMException('The page was left.', 'AbortError'));
  }, [pending, tunnelUp, operationId, run]);

  // Receipts from before stages were recorded have only a status.
  const stage: ClaimStage = entry.stage ?? (entry.status === 'confirmed' ? 'final' : entry.status === 'rejected' ? 'refused' : entry.txHash ? 'sent' : 'waiting');
  const tone = entry.status === 'confirmed' ? 'ok' : entry.status === 'rejected' ? 'bad' : 'busy';
  return (
    <div className="panel stack">
      <div className="row row--between">
        <h2 className="h3">{entry.actionTitle} <span className="muted small">· {entry.gateName}</span></h2>
        <Status tone={tone}>{operationLabel(entry.status)}</Status>
      </div>
      <dl className="kv">
        {entry.choice && (<><dt>Your vote</dt><dd>{entry.choice}</dd></>)}
        <dt>Your ticket secret</dt>
        <dd><Hash value={entry.claim.ticketSecret} /></dd>
        <dt>Public number of the ticket</dt>
        <dd><Hash value={entry.claim.ticketCommitment} /></dd>
        {entry.txHash && (<><dt>Transaction</dt><dd><ExplorerLink kind="tx" value={entry.txHash} /></dd></>)}
        {entry.reason && (<><dt>Reason</dt><dd>{explain({ code: entry.reason }).title}</dd></>)}
      </dl>
      {operationId ? <ClaimProgress stage={stage} /> : <p className="small muted">Saved in this browser, but not sent yet.</p>}
      <Failure error={error} />
      {pending && (
        <div className="row">
          {!busy && <Button small variant="line" disabled={!tunnelUp} onClick={() => void run()}>{operationId ? 'Check now' : 'Send it again'}</Button>}
          <span className="small muted">You can close this page. Unlock your card here later to see how it went.</span>
        </div>
      )}
    </div>
  );
}

export function Redeem() {
  const { secret, claims, lockedReceipts, receipts, withClient } = useRuntime();
  const state = useGate();
  const [actions, setActions] = useState<ActionRow[] | null>(null);
  const [since, setSince] = useState(0);
  const [proving, setProving] = useState(false);
  const [done, setDone] = useState(false);

  const gate: GateInfo | null = state.gate;
  const loadActions = useTask(
    useCallback(async () => {
      if (!gate) return;
      const rows: ActionRow[] = [];
      for (const action of gate.policy.actions) {
        const onChain = await withClient((client) => client.readAction(gate.gateId, action.id));
        rows.push({ id: action.id, title: action.title, choices: action.choices, ...onChain });
      }
      setActions(rows);
    }, [gate, withClient])
  );
  const { run: runLoadActions } = loadActions;
  useEffect(() => {
    setActions(null);
  }, [gate]);
  // Capacity is read again whenever one of this browser's tickets reaches the chain.
  const confirmed = claims.filter((entry) => entry.status === 'confirmed').length;
  useEffect(() => {
    if (gate) void runLoadActions();
  }, [gate, confirmed, runLoadActions]);

  const redeem = useTask(
    useCallback(
      async (action: ActionRow, choice?: number) => {
        if (!gate || !secret) return;
        setSince(Date.now());
        setProving(false);
        setDone(false);
        const claim = await withClient((client) => client.prepareClaim({ gateId: gate.gateId, actionId: action.id, secret, ...(choice === undefined ? {} : { choice }), onProving: () => setProving(true) }));
        const entry: StoredClaim = { claim, gateName: gate.policy.name, actionTitle: action.title, createdAt: Date.now(), ...(choice === undefined ? {} : { choice: action.choices![choice]! }) };
        // Saved before submitting, so a lost connection never loses the ticket.
        await receipts.save(entry);
        try {
          const submitted = await withClient((client) => client.submitClaim(claim));
          receipts.update(claim.statusToken, { claim: submitted, status: submitted.status });
          setDone(true);
        } catch (error) {
          // A definite refusal queued nothing, so this ticket will never exist. Only an uncertain
          // outcome keeps its receipt, so that it can be submitted again.
          if (REFUSED.has((error as { code?: string }).code ?? '')) receipts.remove(claim.statusToken);
          throw error;
        }
      },
      [gate, secret, receipts, withClient]
    )
  );

  return (
    <>
      <PageHead eyebrow="Claim" title="Claim a benefit once">
        Every card can claim each benefit one time. The claim is written to BNB testnet, where anyone can see that a member made it, and when. Nobody can see which member. Some groups also ask a question here, which every card can answer once.
      </PageHead>
      <RequireTunnel>
        <div className="grid2">
          <div className="stack">
            <GatePicker state={state} />
            {gate && <GateSummary gate={gate} />}
            {(gate || lockedReceipts > 0) && <CredentialPanel />}
            {loadActions.busy && <div className="panel row"><span className="spinner" aria-hidden="true" /> Reading the places left from the chain…</div>}
            <Failure error={loadActions.error} />
            {actions?.length === 0 && <Empty title="No benefits">This group has nothing to claim.</Empty>}
            {actions?.map((action) => {
              if (action.choices) return <Question key={action.id} gate={gate!} action={{ ...action, choices: action.choices }} stamp={confirmed} busy={redeem.busy} onVote={(choice) => void redeem.run(action, choice)} />;
              const closed = action.deadline * 1000 < Date.now();
              const full = action.redeemed >= action.capacity;
              return (
                <div key={action.id} className="panel stack">
                  <div className="row row--between">
                    <h2 className="h3">{action.title}</h2>
                    {closed ? <Status tone="bad">Closed</Status> : full ? <Status tone="bad">Full</Status> : <Status tone="ok">{action.capacity - action.redeemed} of {action.capacity} left</Status>}
                  </div>
                  <p className="small muted">Closes {new Date(action.deadline * 1000).toLocaleString()}</p>
                  <div className="row">
                    <Button variant="primary" busy={redeem.busy} disabled={!secret || closed || full || gate?.paused} onClick={() => void redeem.run(action)}>Claim</Button>
                    {!secret && <span className="small muted">Make or unlock your card first.</span>}
                  </div>
                </div>
              );
            })}
            <Failure error={redeem.error} />
          </div>
          <div className="panel stack">
            <h2 className="h3">Step by step</h2>
            <Sequence stages={STAGES} since={since || Number.MAX_SAFE_INTEGER} proving={proving} done={done} failed={Boolean(redeem.error)} />
          </div>
        </div>
      </RequireTunnel>
      <section className="stack" style={{ marginTop: 40 }}>
        <h2 style={{ fontSize: '1.5rem' }}>Your tickets</h2>
        {lockedReceipts > 0 && (
          <Notice tone="info" title={`${lockedReceipts} locked ticket${lockedReceipts === 1 ? '' : 's'}`}>
            Tickets are stored encrypted. Unlock the card that claimed them to read them.
          </Notice>
        )}
        {claims.length === 0 ? (
          lockedReceipts === 0 && <Empty title="No tickets yet">What you claim in this browser is listed here, encrypted, so you can come back to it.</Empty>
        ) : (
          claims.map((entry) => <Receipt key={entry.claim.statusToken} entry={entry} />)
        )}
      </section>
    </>
  );
}
