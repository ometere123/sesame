'use client';
import type { IssuerClient, ServiceHealth } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { Button, Empty, ExplorerLink, Failure, Hash, PageHead, Status } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

const bnb = (wei: string) => (Number(BigInt(wei) / 10n ** 12n) / 1e6).toFixed(6);
export const operationTone = (status: string) => (status === 'confirmed' ? 'ok' : status === 'rejected' ? 'bad' : 'busy');
const KIND: Record<string, string> = { create_gate: 'Create gate', register_action: 'Register action', advance_root: 'New group', set_paused: 'Pause or resume', redeem: 'Redemption' };

function Health() {
  const { withClient } = useRuntime();
  const [health, setHealth] = useState<ServiceHealth | null>(null);
  const load = useTask(useCallback(async () => setHealth(await withClient((c) => c.getServiceHealth())), [withClient]));
  return (
    <div className="panel stack">
      <div className="row row--between">
        <h3>Service</h3>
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
      <Health />
      {data && (
        <>
          <h2 style={{ fontSize: '1.25rem', paddingTop: 12 }}>Recent chain operations</h2>
          {data.operations.length === 0 ? (
            <Empty title="Nothing yet">Creating a gate or changing its members produces a transaction, listed here.</Empty>
          ) : (
            <div className="tablewrap">
              <table>
                <thead><tr><th>Operation</th><th>Gate</th><th>Status</th><th>Transaction</th><th>Gas (tBNB)</th></tr></thead>
                <tbody>
                  {data.operations.slice(0, 20).map((op) => (
                    <tr key={op.id}>
                      <td>{KIND[op.kind] ?? op.kind}<div className="small muted">{new Date(op.created_at * 1000).toLocaleString()}</div></td>
                      <td><Hash value={op.gate_id} head={6} tail={4} /></td>
                      <td><Status tone={operationTone(op.status)}>{op.status}</Status>{op.reason && <div className="mono small">{op.reason}</div>}</td>
                      <td>{op.tx_hash ? <ExplorerLink kind="tx" value={op.tx_hash} /> : <span className="muted">—</span>}</td>
                      <td className="mono small">{op.spent_wei ? bnb(op.spent_wei) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
