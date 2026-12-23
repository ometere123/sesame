'use client';
import type { IssuerClient, IssuerGateDetail } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { bnb, Operations } from '@/components/operations';
import { TelegramGroup } from '@/components/telegram';
import { WalletRulePanel } from '@/components/wallet';
import { Button, ConfirmButton, Empty, ExplorerLink, Failure, Field, Hash, Notice, PageHead, Status } from '@/components/ui';
import { isGateId, useFragmentGate, useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { people } from '@/lib/text';

export function GateDetail() {
  return (
    <>
      <PageHead eyebrow="For organisers" title="Manage a group">
        Its state on BNB testnet, its content and what it has cost. Who visits and who claims is not here, because the service never knows.
      </PageHead>
      <IssuerOnly><Loader /></IssuerOnly>
    </>
  );
}

function Loader() {
  const [gateId] = useFragmentGate();
  if (!isGateId(gateId)) {
    return <Empty title="No group chosen">Pick one from <Link className="textlink" href="/issuer/gates" prefetch={false}>your groups</Link>.</Empty>;
  }
  return <Detail key={gateId} gateId={gateId} />;
}

function Detail({ gateId }: { gateId: `0x${string}` }) {
  const read = useCallback((issuer: IssuerClient) => issuer.getGate(gateId), [gateId]);
  const { data, reload, busy, view } = useIssuerData(read);
  const { withIssuer, account } = useRuntime();
  const [message, setMessage] = useState<string | null>(null);
  const act = useTask(
    useCallback(
      async (work: (issuer: IssuerClient) => Promise<unknown>, done: string) => {
        setMessage(null);
        await withIssuer(work);
        setMessage(done);
        await reload();
      },
      [withIssuer, reload]
    )
  );

  if (!data) return <div className="stack">{view}{busy && <p className="muted">Reading the group through Nym…</p>}<div className="row"><Button variant="line" busy={busy} onClick={() => void reload()}>Try again</Button></div></div>;

  const paused = data.chain?.paused ?? false;
  return (
    <div className="stack">
      {view}
      <div className="panel stack">
        <div className="row row--between">
          <h2 className="h3">{data.policy.name}</h2>
          <Status tone={!data.chain ? 'busy' : paused ? 'bad' : 'ok'}>{!data.chain ? 'Waiting for the chain' : paused ? 'Paused' : 'Open'}</Status>
        </div>
        <dl className="kv">
          <dt>Members</dt>
          <dd>{people(data.members.active)} in the group, {data.members.waiting ?? 0} waiting, {data.members.pendingInvites} unused invitation{data.members.pendingInvites === 1 ? '' : 's'}</dd>
          <dt>Room for</dt>
          <dd>{people(data.members.limit - data.members.active - data.members.revoked - (data.members.waiting ?? 0))} more. Removed cards keep their place.</dd>
          <dt>Group address</dt>
          <dd><Hash value={data.gateId} /></dd>
          <dt>Network fees so far</dt>
          <dd className="mono">{bnb(data.gasSpentWei)} tBNB</dd>
        </dl>
        <div className="row">
          <Link href={`/issuer/members#gate=${data.gateId}`} prefetch={false} className="btn btn--small btn--primary">Members and invitations</Link>
          <Link href={`/verify#gate=${data.gateId}`} prefetch={false} className="btn btn--small">See it as a member</Link>
          <Button small variant="line" busy={busy} onClick={() => void reload()}>Refresh</Button>
          {data.chain && (
            <ConfirmButton
              label={paused ? 'Open the group again' : 'Pause the group'}
              variant={paused ? 'line' : 'danger'}
              busy={act.busy}
              consequence={paused ? 'Members can visit and claim again once BNB testnet has confirmed it.' : 'Nobody can visit or claim until you open it again.'}
              onConfirm={() => void act.run((i) => i.setPaused(data.gateId, !paused), `${paused ? 'Opening' : 'Pausing'}. It counts once BNB testnet has confirmed it. Refresh to see.`)}
            />
          )}
        </div>
      </div>

      {data.unpublished && (
        <Notice tone="warn" title="BNB testnet does not have your current group">
          The last change was never confirmed. Until it is, the previous members still get in, including anyone you removed.
          <div className="row" style={{ marginTop: 10 }}>
            <Button small variant="primary" busy={act.busy} onClick={() => void act.run((i) => i.publish(data.gateId), 'Sent again. Refresh in a minute to see it.')}>Publish again</Button>
          </div>
        </Notice>
      )}
      {data.pending && <Notice tone="info">A change of members is on its way to BNB testnet.</Notice>}
      {message && <Notice tone="ok">{message}</Notice>}
      <Failure error={act.error} />

      <h2 className="subhead">Benefits</h2>
      {data.actions.length === 0 ? (
        <Empty title="No benefits">They are fixed when a group is made.</Empty>
      ) : (
        <div className="tablewrap" tabIndex={0}>
          <table>
            <thead><tr><th>Benefit</th><th>Claimed</th><th>Closes</th></tr></thead>
            <tbody>
              {data.actions.map((a) => (
                <tr key={a.id}>
                  <td>{a.title}{a.choices && <><br /><Link className="textlink small" prefetch={false} href={`/redeem#gate=${data.gateId}`}>See the answers</Link></>}</td>
                  <td>
                    <span className="mono">{a.redeemed}{a.capacity ? ` of ${a.capacity}` : ''}</span>
                    {a.capacity ? <div className="meter" role="img" aria-label={`${a.redeemed} of ${a.capacity} claimed`}><i style={{ width: `${Math.min(100, (a.redeemed / a.capacity) * 100)}%` }} /></div> : null}
                  </td>
                  <td className="small">{a.deadline ? new Date(a.deadline * 1000).toLocaleString() : 'not on BNB testnet yet'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="subhead">Members’ content</h2>
      {data.resources.length === 0 && <Empty title="No content">This group only has benefits.</Empty>}
      {data.resources.map((resource) => (
        <Content key={resource.id} gateId={data.gateId} resource={resource} onSaved={reload} />
      ))}

      <WalletRulePanel gateId={data.gateId} />

      <TelegramGroup gateId={data.gateId} />

      <h2 className="subhead">Versions of the member list</h2>
      <div className="tablewrap" tabIndex={0}>
        <table>
          <thead><tr><th>Version</th><th>Places used</th><th>Confirmed on BNB testnet</th></tr></thead>
          <tbody>
            {data.epochs.map((e) => (
              <tr key={e.epoch}>
                <td className="mono">{e.epoch}</td>
                <td className="mono">{e.member_count}</td>
                <td className="small">
                  {e.anchored_at ? new Date(e.anchored_at * 1000).toLocaleString() : <span className="muted">not confirmed</span>}{' '}
                  {e.tx_hash && <ExplorerLink kind="tx" value={e.tx_hash} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {account?.role === 'owner' && <Transfer gateId={data.gateId} />}

      <h2 className="subhead">Transactions of this group</h2>
      <Operations operations={data.operations} />
    </div>
  );
}

/** The owner can hand a group to an organiser, or take it back. */
function Transfer({ gateId }: { gateId: `0x${string}` }) {
  const { withIssuer } = useRuntime();
  const read = useCallback(async (issuer: IssuerClient) => ({ organisers: await issuer.listOrganisers(), group: (await issuer.listGates()).find((g) => g.gate_id === gateId) }), [gateId]);
  const { data, reload, view } = useIssuerData(read);
  const [to, setTo] = useState('');
  const now = data?.group?.organiser_id ?? '';
  useEffect(() => setTo(now), [now]);
  const move = useTask(async () => {
    await withIssuer((i) => i.transferGate(gateId, to || null));
    await reload();
  });
  const name = (id: string) => data?.organisers.find((o) => o.id === id)?.label ?? 'you';
  if (!data?.group) return view;
  return (
    <>
      <h2 className="subhead">Who runs it</h2>
      <div className="panel stack">
        <div className="row row--fields">
          <Field label="Organiser">
            <select value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">You</option>
              {data.organisers.filter((o) => !o.suspended || o.id === now).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </Field>
          <ConfirmButton label="Hand over" busy={move.busy} disabled={to === now} consequence={`From now on ${name(to)} will run it. ${now ? `${name(now)} and their helpers` : 'Your helpers'} lose it at once. Members notice nothing.`} onConfirm={() => void move.run()} />
        </div>
        <Failure error={move.error} />
      </div>
    </>
  );
}

function Content({ gateId, resource, onSaved }: { gateId: `0x${string}`; resource: IssuerGateDetail['resources'][number]; onSaved(): Promise<void> }) {
  const { withIssuer } = useRuntime();
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(false);
  const save = useTask(async () => {
    setSaved(false);
    await withIssuer((i) => i.updateResource(gateId, resource.id, text));
    setText('');
    setSaved(true);
    await onSaved();
  });
  return (
    <div className="panel stack">
      <div className="row row--between">
        <h2 className="h3">{resource.title}</h2>
      </div>
      <p className="small muted">Opens on {resource.audiences.join(', ')}. The title and the web sites are fixed on BNB testnet; the text can change.</p>
      <Field label="Replacement text">
        <textarea value={text} maxLength={32_000} onChange={(e) => { setText(e.target.value); setSaved(false); }} />
      </Field>
      <Failure error={save.error} />
      {saved && <Notice tone="ok">Saved. Members see the new text on their next read.</Notice>}
      <div className="row">
        <ConfirmButton label="Replace text" busy={save.busy} disabled={!text.trim()} consequence="The current text is overwritten." onConfirm={() => void save.run()} />
      </div>
    </div>
  );
}
