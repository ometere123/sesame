'use client';
import type { IssuerClient, IssuerGateDetail } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { bnb, Operations } from '@/components/operations';
import { Button, ConfirmButton, Empty, ExplorerLink, Failure, Field, Hash, Notice, PageHead, Status } from '@/components/ui';
import { isGateId, useFragmentGate, useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

export function GateDetail() {
  return (
    <>
      <PageHead eyebrow="Gate management" title="Manage a gate">
        What the chain enforces for this gate, what it has cost, and the content behind it. Member identities are not here because the service never has them.
      </PageHead>
      <IssuerOnly><Loader /></IssuerOnly>
    </>
  );
}

function Loader() {
  const [gateId] = useFragmentGate();
  if (!isGateId(gateId)) {
    return <Empty title="No gate chosen">Pick one from <Link className="textlink" href="/issuer/gates" prefetch={false}>your gates</Link>.</Empty>;
  }
  return <Detail key={gateId} gateId={gateId} />;
}

function Detail({ gateId }: { gateId: `0x${string}` }) {
  const read = useCallback((issuer: IssuerClient) => issuer.getGate(gateId), [gateId]);
  const { data, reload, busy, view } = useIssuerData(read);
  const { withIssuer } = useRuntime();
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

  if (!data) return <div className="stack">{view}{busy && <p className="muted">Reading the gate through the mixnet…</p>}<div className="row"><Button variant="line" busy={busy} onClick={() => void reload()}>Try again</Button></div></div>;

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
          <dt>Gate</dt>
          <dd><Hash value={data.gateId} /></dd>
          <dt>Epoch on chain</dt>
          <dd className="mono">{data.chain?.epoch ?? '—'}</dd>
          <dt>Members</dt>
          <dd>{data.members.active} active, {data.members.revoked} revoked, room for {data.members.limit - data.members.active - data.members.revoked} · {data.members.pendingInvites} unused invitation{data.members.pendingInvites === 1 ? '' : 's'}</dd>
          <dt>Relayer gas so far</dt>
          <dd className="mono">{bnb(data.gasSpentWei)} tBNB</dd>
        </dl>
        <div className="row">
          <Link href={`/issuer/members#gate=${data.gateId}`} prefetch={false} className="btn btn--small btn--primary">Members and invitations</Link>
          <Link href={`/verify#gate=${data.gateId}`} prefetch={false} className="btn btn--small">Open as holder</Link>
          <Button small variant="line" busy={busy} onClick={() => void reload()}>Refresh</Button>
          {data.chain && (
            <ConfirmButton
              label={paused ? 'Resume gate' : 'Pause gate'}
              variant={paused ? 'line' : 'danger'}
              busy={act.busy}
              consequence={paused ? 'Members can prove and redeem again once the transaction is final.' : 'Every proof, content read and redemption is refused until you resume.'}
              onConfirm={() => void act.run((i) => i.setPaused(data.gateId, !paused), `${paused ? 'Resume' : 'Pause'} submitted. It takes effect when the transaction is final; refresh to see it.`)}
            />
          )}
        </div>
      </div>

      {data.unpublished && (
        <Notice tone="warn" title="The chain does not have your current group">
          Membership changed here, but the new root was never confirmed. Until it is, the previous group still gets in, including anyone you revoked.
          <div className="row" style={{ marginTop: 10 }}>
            <Button small variant="primary" busy={act.busy} onClick={() => void act.run((i) => i.publish(data.gateId), 'Root submitted again. Refresh once it is final.')}>Publish again</Button>
          </div>
        </Notice>
      )}
      {data.pending && <Notice tone="info">A membership update is waiting for the chain.</Notice>}
      {message && <Notice tone="ok">{message}</Notice>}
      <Failure error={act.error} />

      <h2 className="subhead">One-use actions</h2>
      {data.actions.length === 0 ? (
        <Empty title="No actions">Actions are fixed when a gate is created.</Empty>
      ) : (
        <div className="tablewrap" tabIndex={0}>
          <table>
            <thead><tr><th>Action</th><th>Redeemed</th><th>Closes</th></tr></thead>
            <tbody>
              {data.actions.map((a) => (
                <tr key={a.id}>
                  <td>{a.title}<div><Hash value={a.id} head={8} tail={6} /></div></td>
                  <td>
                    <span className="mono">{a.redeemed}{a.capacity ? ` of ${a.capacity}` : ''}</span>
                    {a.capacity ? <div className="meter" role="img" aria-label={`${a.redeemed} of ${a.capacity} redeemed`}><i style={{ width: `${Math.min(100, (a.redeemed / a.capacity) * 100)}%` }} /></div> : null}
                  </td>
                  <td className="small">{a.deadline ? new Date(a.deadline * 1000).toLocaleString() : 'not yet on chain'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="subhead">Protected content</h2>
      {data.resources.length === 0 && <Empty title="No content">This gate only admits members to actions.</Empty>}
      {data.resources.map((resource) => (
        <Content key={resource.id} gateId={data.gateId} resource={resource} onSaved={reload} />
      ))}

      <h2 className="subhead">Group history</h2>
      <div className="tablewrap" tabIndex={0}>
        <table>
          <thead><tr><th>Epoch</th><th>Leaves</th><th>Root</th><th>Final on chain</th></tr></thead>
          <tbody>
            {data.epochs.map((e) => (
              <tr key={e.epoch}>
                <td className="mono">{e.epoch}</td>
                <td className="mono">{e.member_count}</td>
                <td><Hash value={e.root} head={10} tail={6} /></td>
                <td className="small">
                  {e.anchored_at ? new Date(e.anchored_at * 1000).toLocaleString() : <span className="muted">not confirmed</span>}{' '}
                  {e.tx_hash && <ExplorerLink kind="tx" value={e.tx_hash} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="subhead">Transactions for this gate</h2>
      <Operations operations={data.operations} />
    </div>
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
        {resource.sha256 && <span className="small muted">current text <Hash value={resource.sha256} head={8} tail={6} /></span>}
      </div>
      <p className="small muted">Readable from {resource.audiences.join(', ')}. Title and audiences are part of the policy anchored on chain and cannot change; the text can.</p>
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
