'use client';
import type { IssuerClient } from '@saesame/sdk';
import { useCallback, useEffect, useState } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { Button, ConfirmButton, CopyButton, Empty, Failure, Field, Hash, Notice, PageHead } from '@/components/ui';
import { isGateId, useFragmentGate, useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

export function Members() {
  return (
    <>
      <PageHead eyebrow="Enrolment and revocation" title="Members">
        Invite holders, publish the new group, and revoke. Every change is a new root on chain, and old proofs stop working the moment it is final.
      </PageHead>
      <IssuerOnly><Manage /></IssuerOnly>
    </>
  );
}

function Manage() {
  const [gateId, setGateId] = useFragmentGate();
  const read = useCallback((issuer: IssuerClient) => issuer.listGates(), []);
  const gates = useIssuerData(read);
  const { withIssuer, withClient } = useRuntime();
  const [count, setCount] = useState(1);
  const [invites, setInvites] = useState<string[]>([]);
  const [members, setMembers] = useState<{ epoch: number; list: string[] } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);

  const loadMembers = useTask(
    useCallback(async () => {
      if (!isGateId(gateId)) return;
      const gate = await withClient((c) => c.readGate(gateId));
      const { snapshot } = await withClient((c) => c.readGroup(gate));
      setMembers({ epoch: gate.epoch, list: snapshot.members });
      setSelected(new Set());
    }, [gateId, withClient])
  );
  const { run: runLoadMembers } = loadMembers;
  useEffect(() => {
    setMembers(null);
    setInvites([]);
    setMessage(null);
    if (isGateId(gateId)) void runLoadMembers();
  }, [gateId, runLoadMembers]);

  const invite = useTask(async () => {
    if (isGateId(gateId)) setInvites(await withIssuer((i) => i.createInvites(gateId, count)));
  });
  const publish = useTask(async () => {
    if (!isGateId(gateId)) return;
    setMessage(null);
    const result = await withIssuer((i) => i.publish(gateId));
    setMessage(`Epoch ${result.epoch} submitted. It is live once the transaction is final.`);
  });
  const revoke = useTask(async () => {
    if (!isGateId(gateId)) return;
    setMessage(null);
    const result = await withIssuer((i) => i.revoke(gateId, [...selected]));
    setSelected(new Set());
    setMessage(`Revocation submitted as epoch ${result.epoch}. Access ends for those members once it is final.`);
  });

  const toggle = (value: string) => setSelected((s) => {
    const next = new Set(s);
    if (!next.delete(value)) next.add(value);
    return next;
  });

  return (
    <div className="stack">
      {gates.view}
      <div className="panel stack">
        <Field label="Gate">
          <select value={gateId} onChange={(e) => { setGateId(e.target.value); window.history.replaceState(null, '', `#gate=${e.target.value}`); }}>
            <option value="">Choose a gate…</option>
            {gates.data?.map((g) => <option key={g.gate_id} value={g.gate_id}>{g.name}</option>)}
          </select>
        </Field>
      </div>

      {!isGateId(gateId) ? (
        <Empty title="Choose a gate">Its members and invitations appear here.</Empty>
      ) : (
        <>
          {message && <Notice tone="ok">{message}</Notice>}
          <div className="panel stack">
            <h2 className="h3">Invite</h2>
            <p className="muted small">Send each code to one person, over a channel you trust. When they enrol, publish to admit them.</p>
            <div className="row">
              <input className="input" style={{ width: 100 }} type="number" min={1} max={50} value={count} onChange={(e) => setCount(Number(e.target.value))} aria-label="Number of invitations" />
              <Button variant="primary" busy={invite.busy} onClick={() => void invite.run()}>Create invitations</Button>
              <Button variant="line" busy={publish.busy} onClick={() => void publish.run()}>Publish enrolled members</Button>
            </div>
            <Failure error={invite.error} />
            <Failure error={publish.error} />
            {invites.length > 0 && (
              <Notice tone="warn" title="Shown once. Copy them now.">
                {invites.map((code) => <div key={code} className="hash" style={{ display: 'flex' }}><span>{code}</span><CopyButton value={code} /></div>)}
              </Notice>
            )}
          </div>

          <div className="panel stack">
            <div className="row row--between">
              <h2 className="h3">Group{members ? ` at epoch ${members.epoch}` : ''}</h2>
              <Button small variant="line" busy={loadMembers.busy} onClick={() => void loadMembers.run()}>Reload from chain</Button>
            </div>
            <Failure error={loadMembers.error} />
            <Failure error={revoke.error} />
            {members && (
              <>
                <p className="muted small">This is the public snapshot every holder downloads. You know which person each commitment belongs to; the verifier does not learn which one is logging in.</p>
                <ul style={{ maxHeight: 360, overflow: 'auto' }}>
                  {members.list.map((commitment, i) => (
                    <li key={`${i}-${commitment}`} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
                      <span className="mono small muted" style={{ width: 34 }}>{i + 1}</span>
                      {commitment === '0' ? (
                        <span className="small muted">revoked</span>
                      ) : (
                        <>
                          <input type="checkbox" checked={selected.has(commitment)} onChange={() => toggle(commitment)} aria-label={`Select member ${i + 1}`} />
                          <Hash value={commitment} head={14} tail={8} />
                        </>
                      )}
                    </li>
                  ))}
                </ul>
                <div className="row">
                  <ConfirmButton variant="danger" label={`Revoke ${selected.size || ''} selected`} busy={revoke.busy} disabled={selected.size === 0} consequence="This publishes a new root. It cannot be undone; a member must be invited again." onConfirm={() => void revoke.run()} />
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
