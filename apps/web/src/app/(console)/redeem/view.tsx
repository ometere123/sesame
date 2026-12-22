'use client';
import type { GateInfo } from '@saesame/sdk';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RequireTunnel } from '@/components/connection';
import { CredentialPanel } from '@/components/credential';
import { GatePicker, GateSummary, useGate } from '@/components/gate';
import { Sequence, type Stage } from '@/components/sequence';
import { Button, Empty, ExplorerLink, Failure, Hash, Notice, PageHead, Status } from '@/components/ui';
import { explain } from '@/lib/errors';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import type { StoredClaim } from '@/lib/storage';
import { operationLabel } from '@/components/operations';

const STAGES: Stage[] = [
  { id: 'Read gate root from BNB testnet', title: 'Read the root and the action', note: 'F1 · capacity and deadline come from the chain' },
  { id: 'Download the whole group snapshot', title: 'Download the whole group', note: 'F3 · identical for every holder' },
  { id: 'local-proof', title: 'Build an action-bound proof', note: 'Bound to this ticket, so nobody can redirect it' },
  { id: 'Submit the redemption', title: 'Hand it to the relayer', note: 'F6 · you need no wallet and pay no gas' }
];

interface ActionRow {
  id: `0x${string}`;
  title: string;
  deadline: number;
  capacity: number;
  redeemed: number;
}

const FINAL = new Set(['confirmed', 'rejected']);
const REFUSED = new Set(['NULLIFIER_USED', 'STALE_ROOT', 'GATE_PAUSED', 'ACTION_CLOSED', 'CAPACITY_REACHED', 'BAD_PROOF', 'INVALID_REQUEST', 'NOT_FOUND', 'RATE_LIMITED', 'CHAIN_UNAVAILABLE']);

function Receipt({ entry }: { entry: StoredClaim }) {
  const { withClient, receipts, tunnelUp } = useRuntime();
  const current = useRef(entry);
  current.current = entry;

  const check = useTask(
    useCallback(async () => {
      const { claim } = current.current;
      if (!claim.operationId) {
        // The page was closed between saving and submitting: submitting again is safe.
        const submitted = await withClient((client) => client.submitClaim(claim));
        receipts.update(claim.statusToken, { claim: submitted, status: submitted.status });
        return;
      }
      const view = await withClient((client) => client.getRedemptionStatus(claim));
      let onChain = current.current.onChain;
      if (view.status === 'confirmed' && !onChain) onChain = await withClient((client) => client.isTicketOnChain(claim));
      receipts.update(claim.statusToken, { status: view.status, txHash: view.txHash, reason: view.reason, onChain });
    }, [receipts, withClient])
  );

  const pending = !FINAL.has(entry.status ?? '');
  const { run } = check;
  useEffect(() => {
    if (!pending || !tunnelUp || !entry.claim.operationId) return;
    const timer = setInterval(() => void run(), 9000);
    return () => clearInterval(timer);
  }, [pending, tunnelUp, entry.claim.operationId, run]);

  const tone = entry.status === 'confirmed' ? 'ok' : entry.status === 'rejected' ? 'bad' : 'busy';
  return (
    <div className="panel stack">
      <div className="row row--between">
        <h2 className="h3">{entry.actionTitle} <span className="muted small">· {entry.gateName}</span></h2>
        <Status tone={tone}>{operationLabel(entry.status)}</Status>
      </div>
      <dl className="kv">
        <dt>Your ticket secret</dt>
        <dd><Hash value={entry.claim.ticketSecret} /></dd>
        <dt>Ticket commitment (public)</dt>
        <dd><Hash value={entry.claim.ticketCommitment} /></dd>
        {entry.txHash && (<><dt>Transaction</dt><dd><ExplorerLink kind="tx" value={entry.txHash} /></dd></>)}
        {entry.reason && (<><dt>Reason</dt><dd>{explain({ code: entry.reason }).title} <span className="mono small">{entry.reason}</span></dd></>)}
        {entry.onChain !== undefined && (<><dt>Checked on chain by you</dt><dd>{entry.onChain ? 'Yes: the finalized contract state holds your commitment.' : 'Not yet visible in finalized state.'}</dd></>)}
      </dl>
      <Failure error={check.error} />
      {pending && (
        <div className="row">
          <Button small variant="line" busy={check.busy} disabled={!tunnelUp} onClick={() => void run()}>{entry.claim.operationId ? 'Check now' : 'Submit again'}</Button>
          <span className="small muted">Checks itself every few seconds while this page is open.</span>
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
        rows.push({ id: action.id, title: action.title, ...onChain });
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
      async (action: ActionRow) => {
        if (!gate || !secret) return;
        setSince(Date.now());
        setProving(false);
        setDone(false);
        const claim = await withClient((client) => client.prepareClaim({ gateId: gate.gateId, actionId: action.id, secret, onProving: () => setProving(true) }));
        const entry: StoredClaim = { claim, gateName: gate.policy.name, actionTitle: action.title, createdAt: Date.now() };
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
      <PageHead eyebrow="On-chain redemption" title="Redeem a one-use ticket">
        One ticket per credential per action, recorded on BNB testnet. The record shows that someone eligible redeemed, and when. It does not show who.
      </PageHead>
      <RequireTunnel>
        <div className="grid2">
          <div className="stack">
            <GatePicker state={state} />
            {gate && <GateSummary gate={gate} />}
            {gate && <CredentialPanel />}
            {loadActions.busy && <div className="panel row"><span className="spinner" aria-hidden="true" /> Reading actions from the chain…</div>}
            <Failure error={loadActions.error} />
            {actions?.length === 0 && <Empty title="No actions">This gate has nothing to redeem.</Empty>}
            {actions?.map((action) => {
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
                    <Button variant="primary" busy={redeem.busy} disabled={!secret || closed || full || gate?.paused} onClick={() => void redeem.run(action)}>Redeem</Button>
                    {!secret && <span className="small muted">Unlock a credential first.</span>}
                  </div>
                </div>
              );
            })}
            <Failure error={redeem.error} />
          </div>
          <div className="panel stack">
            <h2 className="h3">Sequence</h2>
            <Sequence stages={STAGES} since={since || Number.MAX_SAFE_INTEGER} proving={proving} done={done} failed={Boolean(redeem.error)} />
          </div>
        </div>
      </RequireTunnel>
      <section className="stack" style={{ marginTop: 40 }}>
        <h2 style={{ fontSize: '1.5rem' }}>Your receipts</h2>
        {lockedReceipts > 0 && (
          <Notice tone="info" title={`${lockedReceipts} sealed receipt${lockedReceipts === 1 ? '' : 's'}`}>
            Receipts hold ticket secrets, so they are stored encrypted. Unlock the credential that made them to read them.
          </Notice>
        )}
        {claims.length === 0 ? (
          lockedReceipts === 0 && <Empty title="No tickets yet">Redemptions made in this browser are listed here, encrypted, so you can check them later.</Empty>
        ) : (
          claims.map((entry) => <Receipt key={entry.claim.statusToken} entry={entry} />)
        )}
      </section>
    </>
  );
}
