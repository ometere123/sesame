'use client';
import type { IssuerAccount, IssuerClient, IssuerGate, IssuerOperation, Limits, RelayerFunds, ServiceHealth } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { bnb, Operations } from '@/components/operations';
import { ReviewerPasses } from '@/components/reviewer-passes';
import { TelegramBot } from '@/components/telegram';
import { Button, ExplorerLink, Failure, Notice, PageHead, Status } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { people } from '@/lib/text';

const JOB: Record<string, string> = { reconcile: 'Follows transactions', sync: 'Reads the chain', cleanup: 'Ends memberships, clears old data' };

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
          <dt>Contracts on BNB testnet</dt>
          <dd><Status tone={health.chain === 'ok' ? 'ok' : 'bad'}>{health.chain === 'ok' ? 'As expected' : 'Not as expected'}</Status></dd>
          {health.jobs.map((job) => (
            <span key={job.name} style={{ display: 'contents' }}>
              <dt>{JOB[job.name] ?? job.name}</dt>
              <dd className="small">{job.last_success ? `last done ${new Date(job.last_success * 1000).toLocaleString()}, ${job.runs} runs` : 'has not run yet'}</dd>
            </span>
          ))}
        </dl>
      ) : (
        <p className="muted small">Its contracts and its regular work, as the service reports them.</p>
      )}
    </div>
  );
}

/** What the service still has to pay network fees with, and whether its way to the chain is open. */
function Gas({ funds }: { funds: RelayerFunds }) {
  const { relayers, budget, claimsLeft, relays } = funds;
  const low = relayers.filter((r) => r.low);
  const deaf = relays.filter((r) => !r.ok || r.unlisted.length);
  return (
    <div className="panel stack">
      <div className="row row--between">
        <h2 className="h3">Network fees</h2>
        <Status tone={low.length || budget.low ? 'bad' : 'ok'}>{`about ${claimsLeft.toLocaleString()} claims left`}</Status>
      </div>
      {low.length > 0 && (
        <Notice tone="warn" title={low.length === relayers.length ? 'The paying account is running low' : `${low.length} of ${relayers.length} paying accounts are running low`}>
          Send testnet BNB to {low.length === 1 ? 'this address' : 'these addresses'}: {low.map((r) => <ExplorerLink key={r.address} kind="address" value={r.address} />)}
        </Notice>
      )}
      {budget.low && (
        <Notice tone="warn" title="The fee budget is nearly used up">
          Claims and member updates stop when it is. To go on, raise <code>RELAYER_MAX_GAS_BUDGET_WEI</code> on the service.
        </Notice>
      )}
      <dl className="kv">
        {relayers.map((r, i) => (
          <span key={r.address} style={{ display: 'contents' }}>
            <dt>Paying account {relayers.length > 1 ? i + 1 : ''}</dt>
            <dd><span className="mono">{bnb(r.balanceWei)} tBNB</span> <ExplorerLink kind="address" value={r.address} />{r.inFlight > 0 && <span className="small muted"> · {r.inFlight} on the way</span>}</dd>
          </span>
        ))}
        <dt>Budget</dt>
        <dd><span className="mono">{bnb(budget.remainingWei)}</span> of {bnb(budget.totalWei)} tBNB left{budget.reservedWei !== '0' && <span className="small muted"> · {bnb(budget.reservedWei)} set aside</span>}</dd>
        {relays.map((relay, i) => (
          <span key={relay.host} style={{ display: 'contents' }}>
            <dt>Nym relay {relays.length > 1 ? i + 1 : ''}</dt>
            <dd><Status tone={!relay.ok || relay.unlisted.length ? 'bad' : 'ok'}>{!relay.ok ? 'Not answering' : relay.unlisted.length ? 'Does not list every paying account' : 'Answering'}</Status> <span className="small muted">{relay.host}</span></dd>
          </span>
        ))}
      </dl>
      {deaf.length > 0 && deaf.length < relays.length && <p className="small muted">The other relay carries the calls meanwhile. Nothing goes around Nym.</p>}
    </div>
  );
}

/** What of an organiser's limits is in use. */
export function Used({ limits, used }: { limits: Limits; used: Limits }) {
  const rows = [['Groups', used.groups, limits.groups], ['Updates today', used.publicationsPerDay, limits.publicationsPerDay], ['Places to claim', used.claims, limits.claims]] as const;
  return (
    <dl className="kv">
      {rows.map(([name, now, most]) => (
        <span key={name} style={{ display: 'contents' }}>
          <dt>{name}</dt>
          <dd><span className="mono">{now.toLocaleString()} of {most.toLocaleString()}</span></dd>
        </span>
      ))}
    </dl>
  );
}

export function Overview() {
  return (
    <>
      <PageHead eyebrow="For organisers" title="Overview">
        Run groups whose members can show that they belong without saying who they are. The service pays the network fees.
      </PageHead>
      <IssuerOnly roles={['owner', 'organiser', 'helper']}><Panels /></IssuerOnly>
    </>
  );
}

function Panels() {
  const { account } = useRuntime();
  const role = account!.role;
  const read = useCallback(
    async (issuer: IssuerClient): Promise<{ groups: IssuerGate[]; operations: IssuerOperation[]; funds: RelayerFunds | null; me: IssuerAccount }> => {
      const [me, groups] = [await issuer.getAccount(), await issuer.listGates()];
      return { me, groups, operations: role === 'helper' ? [] : await issuer.listOperations(), funds: role === 'owner' ? await issuer.getRelayers() : null };
    },
    [role]
  );
  const { data, reload, busy, view } = useIssuerData(read);
  const waiting = data?.groups.filter((g) => g.waiting) ?? [];
  return (
    <div className="stack">
      {view}
      <div className="row">
        {role !== 'helper' && <Link href="/issuer/gates/new" prefetch={false} className="btn btn--primary">New group</Link>}
        <Link href="/issuer/members" prefetch={false} className="btn btn--line">Invite people</Link>
        <Button variant="line" busy={busy} onClick={() => void reload()}>Refresh</Button>
      </div>
      {waiting.map((g) => (
        <Notice key={g.gate_id} tone="info" title={`${people(g.waiting!)} ${g.waiting === 1 ? 'is' : 'are'} waiting for ${g.title ?? g.name}`}>
          <Link className="textlink" href={`/issuer/members#gate=${g.gate_id}`} prefetch={false}>{role === 'helper' ? 'See the group →' : 'Let them in →'}</Link>
        </Notice>
      ))}
      {data && waiting.length === 0 && <p className="muted small">Nobody is waiting to be let in.</p>}
      {data?.me.limits && data.me.used && (
        <div className="panel stack">
          <h2 className="h3">What you can use</h2>
          <Used limits={data.me.limits} used={data.me.used} />
        </div>
      )}
      {data?.funds && <Gas funds={data.funds} />}
      {role === 'owner' && <ReviewerPasses />}
      {role === 'owner' && <TelegramBot />}
      {role === 'owner' && <Health />}
      {data && role !== 'helper' && (
        <>
          <h2 className="subhead">Recent transactions</h2>
          <Operations operations={data.operations.slice(0, 20)} groups={new Map(data.groups.map((g) => [g.gate_id, g.title ?? g.name]))} />
        </>
      )}
    </div>
  );
}
