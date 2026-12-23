'use client';
import type { IssuerClient, RelayerFunds, ServiceHealth } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { bnb, Operations } from '@/components/operations';
import { ReviewerPasses } from '@/components/reviewer-passes';
import { Button, ExplorerLink, Failure, Notice, PageHead, Status } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

function Health() {
  const { withClient } = useRuntime();
  const [health, setHealth] = useState<ServiceHealth | null>(null);
  const load = useTask(useCallback(async () => setHealth(await withClient((c) => c.getServiceHealth())), [withClient]));
  return (
    <div className="panel stack">
      <div className="row row--between">
        <h2 className="h3">Service</h2>
        <Button small variant="line" busy={load.busy} onClick={() => void load.run()}>{health ? 'Refresh' : 'Check'}</Button>
      </div>
      <Failure error={load.error} />
      {health ? (
        <dl className="kv">
          <dt>Deployed contracts</dt>
          <dd><Status tone={health.chain === 'ok' ? 'ok' : 'bad'}>{health.chain === 'ok' ? 'Code matches' : health.chain}</Status></dd>
          {health.jobs.map((job) => (
            <span key={job.name} style={{ display: 'contents' }}>
              <dt>Job: {job.name}</dt>
              <dd className="small">{job.last_success ? `last succeeded ${new Date(job.last_success * 1000).toLocaleString()}, ${job.runs} runs` : 'has not run yet'}</dd>
            </span>
          ))}
        </dl>
      ) : (
        <p className="muted small">Contract identity and the scheduled jobs, as reported by the service.</p>
      )}
    </div>
  );
}

/** What the relayer still has to pay with, and whether its way to the chain is open. */
function Gas({ funds }: { funds: RelayerFunds }) {
  const { relayers, budget, claimsLeft, relays } = funds;
  const low = relayers.filter((r) => r.low);
  const deaf = relays.filter((r) => !r.ok || r.unlisted.length);
  return (
    <div className="panel stack">
      <div className="row row--between">
        <h2 className="h3">Gas</h2>
        <Status tone={low.length || budget.low ? 'bad' : 'ok'}>{`about ${claimsLeft.toLocaleString()} claims left`}</Status>
      </div>
      {low.length > 0 && (
        <Notice tone="warn" title={low.length === relayers.length ? 'The relayer is running out of gas' : `${low.length} of ${relayers.length} relayer keys are low on gas`}>
          Send testnet BNB to {low.length === 1 ? 'this address' : 'these addresses'}: {low.map((r) => <ExplorerLink key={r.address} kind="address" value={r.address} />)}
        </Notice>
      )}
      {budget.low && (
        <Notice tone="warn" title="The gas budget is nearly used up">
          Claims and membership changes stop when it is. Raise RELAYER_MAX_GAS_BUDGET_WEI on the service to go on.
        </Notice>
      )}
      <dl className="kv">
        {relayers.map((r, i) => (
          <span key={r.address} style={{ display: 'contents' }}>
            <dt>Relayer {relayers.length > 1 ? i + 1 : ''}</dt>
            <dd><span className="mono">{bnb(r.balanceWei)} tBNB</span> <ExplorerLink kind="address" value={r.address} />{r.inFlight > 0 && <span className="small muted"> · {r.inFlight} on the way</span>}</dd>
          </span>
        ))}
        <dt>Budget</dt>
        <dd><span className="mono">{bnb(budget.remainingWei)}</span> of {bnb(budget.totalWei)} tBNB left{budget.reservedWei !== '0' && <span className="small muted"> · {bnb(budget.reservedWei)} set aside</span>}</dd>
        {relays.map((relay, i) => (
          <span key={relay.host} style={{ display: 'contents' }}>
            <dt>Nym relay {relays.length > 1 ? i + 1 : ''}</dt>
            <dd><Status tone={!relay.ok || relay.unlisted.length ? 'bad' : 'ok'}>{!relay.ok ? 'Not answering' : relay.unlisted.length ? 'Does not list every relayer key' : 'Answering'}</Status> <span className="small muted">{relay.host}</span></dd>
          </span>
        ))}
      </dl>
      {deaf.length > 0 && deaf.length < relays.length && <p className="small muted">The other relay carries the calls meanwhile. Nothing goes around Nym.</p>}
    </div>
  );
}

export function Overview() {
  return (
    <>
      <PageHead eyebrow="Issuer console" title="Overview">
        What the service is doing on chain for you. Gate roots are written by the relayer from the issuer’s signature; holders never pay gas.
      </PageHead>
      <IssuerOnly><Panels /></IssuerOnly>
    </>
  );
}

function Panels() {
  const read = useCallback(async (issuer: IssuerClient) => ({ gates: await issuer.listGates(), operations: await issuer.listOperations(), funds: await issuer.getRelayers() }), []);
  const { data, reload, busy, view } = useIssuerData(read);
  return (
    <div className="stack">
      {view}
      <div className="row">
        <Link href="/issuer/gates/new" prefetch={false} className="btn btn--primary">Create a gate</Link>
        <Link href="/issuer/members" prefetch={false} className="btn btn--line">Manage members</Link>
        <Button variant="line" busy={busy} onClick={() => void reload()}>Refresh</Button>
      </div>
      {data && <Gas funds={data.funds} />}
      <ReviewerPasses />
      <Health />
      {data && (
        <>
          <h2 style={{ fontSize: '1.25rem', paddingTop: 12 }}>Recent chain operations</h2>
          <Operations operations={data.operations.slice(0, 20)} showGate />
        </>
      )}
    </div>
  );
}
