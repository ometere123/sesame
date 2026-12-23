'use client';
import type { Invitation, IssuerClient, MemberList } from '@saesame/sdk';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CopyField, IssuerOnly, useIssuerData } from '@/components/issuer';
import { NamesPanel } from '@/components/names';
import { Button, ConfirmButton, Empty, Failure, Field, Hash, Notice, PageHead, Status } from '@/components/ui';
import { isGateId, useFragmentGate, useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { dateAndTime, lastDay, people } from '@/lib/text';

type Hex = `0x${string}`;
type Member = MemberList['members'][number];

/** How long a membership can last. 0 stands for no end. */
const LENGTHS = [[0, 'No end'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [180, '180 days'], [365, '1 year']] as const;
const STATE: Record<Member['state'], { tone: 'ok' | 'busy' | 'idle' | 'bad'; label: string }> = {
  member: { tone: 'ok', label: 'In the group' },
  waiting: { tone: 'busy', label: 'Waiting' },
  expired: { tone: 'idle', label: 'Membership over' },
  removed: { tone: 'idle', label: 'Removed' }
};

export function Members() {
  return (
    <>
      <PageHead eyebrow="For organisers" title="Members and invitations">
        Send each person their own link. When they have joined, let them in.
      </PageHead>
      <IssuerOnly roles={['owner', 'organiser', 'helper']}><Choose /></IssuerOnly>
    </>
  );
}

function Choose() {
  const [gateId, setGateId] = useFragmentGate();
  const { account } = useRuntime();
  const read = useCallback((issuer: IssuerClient) => issuer.listGates(), []);
  const { data, reload, view } = useIssuerData(read);
  const group = data?.find((g) => g.gate_id === gateId);
  // One group needs no choosing.
  useEffect(() => {
    if (!isGateId(gateId) && data?.length === 1) setGateId(data[0]!.gate_id);
  }, [data, gateId, setGateId]);

  return (
    <div className="stack">
      {view}
      <div className="panel stack">
        <Field label="Group">
          <select value={group ? gateId : ''} onChange={(e) => { setGateId(e.target.value); window.history.replaceState(null, '', `#gate=${e.target.value}`); }}>
            <option value="">Choose a group…</option>
            {data?.map((g) => <option key={g.gate_id} value={g.gate_id}>{g.title ?? g.name}</option>)}
          </select>
        </Field>
      </div>
      {!group ? (
        data && <Empty title={data.length ? 'Choose a group' : 'No groups'}>{data.length ? 'Its members and invitations appear here.' : account?.role === 'helper' ? 'You have not been given one yet.' : 'Make one first.'}</Empty>
      ) : (
        <Manage key={gateId} gateId={group.gate_id} title={group.title ?? group.name} waiting={group.waiting ?? 0} reloadGroups={reload} />
      )}
    </div>
  );
}

function Manage({ gateId, title, waiting, reloadGroups }: { gateId: Hex; title: string; waiting: number; reloadGroups(): Promise<void> }) {
  const { withIssuer, account, names } = useRuntime();
  const helper = account!.role === 'helper';
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [length, setLength] = useState(0);
  const [list, setList] = useState<MemberList | null>(null);

  const load = useTask(useCallback(async () => {
    if (!helper) setList(await withIssuer((i) => i.listMembers(gateId)));
  }, [helper, gateId, withIssuer]));
  const { run: loadList } = load;
  useEffect(() => void loadList(), [loadList]);

  const act = useTask(async (work: (issuer: IssuerClient) => Promise<string>) => {
    setMessage(null);
    setMessage(await withIssuer(work));
    setSelected(new Set());
    await Promise.all([reloadGroups(), loadList()]);
  });

  // Once somebody has joined, their name also belongs to their card, so a later invitation keeps it.
  useEffect(() => {
    if (!names.all || !list) return;
    const learned = list.members.filter((m) => m.inviteId && names.all![m.inviteId] && names.all![m.commitment] !== names.all![m.inviteId]);
    if (learned.length) void names.set(Object.fromEntries(learned.map((m) => [m.commitment, names.all![m.inviteId!]!])));
  }, [list, names]);

  const chosen = list?.members.filter((m) => selected.has(m.commitment)) ?? [];
  const removable = chosen.filter((m) => m.state === 'member' || m.state === 'waiting');
  const nameOf = (m: { inviteId: string | null; commitment?: string }) => (m.commitment && names.all?.[m.commitment]) || (m.inviteId && names.all?.[m.inviteId]) || null;
  const toggle = (value: string) => setSelected((s) => {
    const next = new Set(s);
    if (!next.delete(value)) next.add(value);
    return next;
  });

  // Shown in one piece, so that nothing moves under the pointer when the list arrives.
  if (!helper && !list) {
    return load.error
      ? <div className="stack"><Failure error={load.error} /><div className="row"><Button small variant="line" busy={load.busy} onClick={() => void loadList()}>Try again</Button></div></div>
      : <p className="muted" role="status"><span className="spinner" aria-hidden="true" /> Loading the members…</p>;
  }

  return (
    <>
      <div className="panel stack" aria-label="Waiting">
        <div className="row row--between">
          <h2 className="h3">{waiting === 0 ? 'Nobody is waiting' : `${people(waiting)} ${waiting === 1 ? 'is' : 'are'} waiting`}</h2>
          <div className="row">
            <Button small variant="line" busy={load.busy} onClick={() => void Promise.all([reloadGroups(), loadList()])}>Refresh</Button>
            {!helper && (
              <Button variant="primary" busy={act.busy} disabled={waiting === 0} onClick={() => void act.run(async (i) => {
                await i.publish(gateId);
                return `Published. They are in as soon as BNB testnet has confirmed it, usually within a minute.`;
              })}>Publish</Button>
            )}
          </div>
        </div>
        <p className="small muted">{helper ? 'They have joined with an invitation. Your organiser lets them in.' : 'They have joined with an invitation. Publishing lets all of them in and writes the new group to BNB testnet.'}</p>
        {message && <Notice tone="ok">{message}</Notice>}
        <Failure error={act.error} />
        {list?.pending && <p className="small muted">A change is on its way to BNB testnet.</p>}
      </div>

      <Invite gateId={gateId} title={title} onMade={loadList} />
      <NamesPanel />

      {!helper && (
        <div className="panel stack">
          <h2 className="h3">Members</h2>
          <p className="muted small">You see who joined with which invitation. Neither you nor the service can see which member is visiting or claiming.</p>
          <Failure error={load.error} />
          {list && list.members.length === 0 && <Empty title="Nobody yet">People appear here once they have used an invitation.</Empty>}
          {list && list.members.length > 0 && (
            <>
              <div className="tablewrap" tabIndex={0}>
                <table>
                  <thead><tr><th><span className="sr">Select</span></th><th>{names.all ? 'Name' : 'Card'}</th><th>State</th><th>Member until</th></tr></thead>
                  <tbody>
                    {list.members.map((m) => (
                      <tr key={m.commitment} data-state={m.state}>
                        <td><input type="checkbox" checked={selected.has(m.commitment)} onChange={() => toggle(m.commitment)} aria-label={`Select ${nameOf(m) ?? `card ${m.commitment.slice(0, 8)}`}`} /></td>
                        <td>{names.all && <NameField value={nameOf(m) ?? ''} onSave={(name) => names.set({ [m.commitment]: name, ...(m.inviteId ? { [m.inviteId]: name } : {}) })} />}<Hash value={m.commitment} head={8} tail={4} />{m.byWallet && <span className="small muted"> joined with a wallet</span>}</td>
                        <td><Status tone={STATE[m.state].tone}>{STATE[m.state].label}</Status></td>
                        <td className="small">{m.state === 'removed' ? '—' : m.memberUntil === null ? 'No end' : lastDay(m.memberUntil)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="row row--fields">
                <Field label="New length, from today">
                  <select value={length} onChange={(e) => setLength(Number(e.target.value))}>{LENGTHS.map(([days, label]) => <option key={days} value={days}>{label}</option>)}</select>
                </Field>
                <ConfirmButton
                  label={`Renew ${selected.size || ''} selected`}
                  busy={act.busy}
                  disabled={selected.size === 0}
                  consequence={chosen.some((m) => m.state === 'removed' || m.state === 'expired') ? 'Those who are out will wait to be let back in.' : length === 0 ? 'Their membership will not end.' : `Their membership will last ${length} days from today.`}
                  onConfirm={() => void act.run(async (i) => {
                    const { renewed } = await i.renew(gateId, [...selected], length || null);
                    return `${people(renewed)} renewed.`;
                  })}
                />
                <ConfirmButton
                  variant="danger"
                  label={`Remove ${removable.length || ''} selected`}
                  busy={act.busy}
                  disabled={removable.length === 0}
                  consequence="Their access ends once BNB testnet has confirmed it. They can come back only with a new invitation or if you renew them."
                  onConfirm={() => void act.run(async (i) => {
                    const { operationId } = await i.revoke(gateId, removable.map((m) => m.commitment));
                    return operationId ? 'Removed. Their access ends as soon as BNB testnet has confirmed it, usually within a minute.' : 'Removed. They were still waiting, so they never had access.';
                  })}
                />
              </div>
            </>
          )}
          {list && list.invitations.length > 0 && (
            <>
              <h3 className="h4">Invitations nobody has used yet</h3>
              <ul className="small">
                {list.invitations.map((i) => (
                  <li key={i.inviteId}>{nameOf(i) ?? 'No name'} <span className="muted">· works until {dateAndTime(i.expiresAt)}{i.memberDays === null ? '' : ` · membership of ${i.memberDays} days`}</span></li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </>
  );
}

function NameField({ value, onSave }: { value: string; onSave(name: string): Promise<void> }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return <input className="input namefield" aria-label="Name" placeholder="Add a name" maxLength={80} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim() !== value) void onSave(text); }} />;
}

/** One link per person. With names unlocked, one name per line says who each is for. */
function Invite({ gateId, title, onMade }: { gateId: Hex; title: string; onMade(): Promise<void> }) {
  const { withIssuer, names } = useRuntime();
  const [who, setWho] = useState('');
  const [count, setCount] = useState(1);
  const [validDays, setValidDays] = useState(7);
  const [memberDays, setMemberDays] = useState(0);
  const [made, setMade] = useState<Array<Invitation & { name: string | null }>>([]);
  const wanted = names.all ? who.split('\n').map((n) => n.trim()).filter(Boolean) : [];
  const number = wanted.length || count;

  const invite = useTask(async () => {
    const invitations = await withIssuer((i) => i.createInvitations(gateId, number, { validDays, ...(memberDays ? { memberDays } : {}) }));
    setMade(invitations.map((v, i) => ({ ...v, name: wanted[i] ?? null })));
    if (wanted.length) await names.set(Object.fromEntries(invitations.map((v, i) => [v.inviteId, wanted[i]!])));
    setWho('');
    await onMade();
  });

  return (
    <form className="panel stack" onSubmit={(e: FormEvent) => { e.preventDefault(); void invite.run(); }}>
      <h2 className="h3">Invite people</h2>
      <p className="muted small">Each link lets one person join {title}, once. Send it over a channel you trust.</p>
      {names.all && (
        <Field label="Who are they for? One name per line" hint="Only you can read the names. Leave this empty for links without names.">
          <textarea value={who} onChange={(e) => setWho(e.target.value)} />
        </Field>
      )}
      <div className="row row--fields">
        {wanted.length === 0 && <Field label="How many"><input type="number" min={1} max={50} required value={count} onChange={(e) => setCount(Number(e.target.value))} /></Field>}
        <Field label="Link works for (days)"><input type="number" min={1} max={30} required value={validDays} onChange={(e) => setValidDays(Number(e.target.value))} /></Field>
        <Field label="Membership lasts"><select value={memberDays} onChange={(e) => setMemberDays(Number(e.target.value))}>{LENGTHS.map(([days, label]) => <option key={days} value={days}>{label}</option>)}</select></Field>
        <Button type="submit" variant="primary" busy={invite.busy} disabled={number > 50}>{number === 1 ? 'Create the link' : `Create ${number} links`}</Button>
      </div>
      {number > 50 && <p className="small muted">At most 50 at a time.</p>}
      <Failure error={invite.error} />
      {made.length > 0 && (
        <Notice tone="warn" title="Copy these now. They are not shown again.">
          They work until {dateAndTime(made[0]!.expiresAt)}.
          {made.map((v, i) => <CopyField key={v.inviteId} label={v.name ?? `Link ${i + 1}`} value={`${window.location.origin}/join#gate=${gateId}&invite=${v.code}`} />)}
          <div className="row" style={{ marginTop: 10 }}><Button small variant="line" onClick={() => setMade([])}>I have copied them</Button></div>
        </Notice>
      )}
    </form>
  );
}
