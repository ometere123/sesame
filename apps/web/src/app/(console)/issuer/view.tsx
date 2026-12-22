'use client';
import type { IssuerClient, ServiceHealth } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { bnb, Operations } from '@/components/operations';
import { ReviewerPasses } from '@/components/reviewer-passes';
import { Button, ExplorerLink, Failure, PageHead, Status } from '@/components/ui';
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
          {health.relayer && (<><dt>Relayer balance</dt><dd className="mono">{bnb(health.relayer.balanceWei)} tBNB <ExplorerLink kind="address" value={health.relayer.address} /></dd></>)}
          {health.jobs.map((job) => (
            <span key={job.name} style={{ display: 'contents' }}>
              <dt>Job: {job.name}</dt>
              <dd className="small">{job.last_success ? `last succeeded ${new Date(job.last_success * 1000).toLocaleString()}, ${job.runs} runs` : 'has not run yet'}</dd>
            </span>
          ))}
        </dl>
      ) : (
        <p className="muted small">Contract identity, relayer gas and the scheduled jobs, as reported by the service.</p>
      )}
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
  const read = useCallback(async (issuer: IssuerClient) => ({ gates: await issuer.listGates(), operations: await issuer.listOperations() }), []);
  const { data, reload, busy, view } = useIssuerData(read);
  return (
    <div className="stack">
      {view}
      <div className="row">
        <Link href="/issuer/gates/new" prefetch={false} className="btn btn--primary">Create a gate</Link>
        <Link href="/issuer/members" prefetch={false} className="btn btn--line">Manage members</Link>
        <Button variant="line" busy={busy} onClick={() => void reload()}>Refresh</Button>
      </div>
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
