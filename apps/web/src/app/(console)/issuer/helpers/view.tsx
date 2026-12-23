'use client';
import type { Helper, IssuerClient, IssuerGate } from '@saesame/sdk';
import { useCallback, useState, type FormEvent } from 'react';
import { IssuerOnly, NewKey, useIssuerData } from '@/components/issuer';
import { Button, ConfirmButton, Empty, Failure, Field, PageHead, Status } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

type Hex = `0x${string}`;

export function Helpers() {
  return (
    <>
      <PageHead eyebrow="For organisers" title="Helpers">
        A helper can invite people to the groups you choose and see how many are waiting. They cannot let anyone in, remove anyone, pause or edit.
      </PageHead>
      <IssuerOnly><List /></IssuerOnly>
    </>
  );
}

function Groups({ groups, value, onChange }: { groups: IssuerGate[]; value: Hex[]; onChange(next: Hex[]): void }) {
  return (
    <fieldset className="checks">
      <legend>Groups they can invite to</legend>
      {groups.length === 0 && <p className="small muted">You have no groups yet.</p>}
      {groups.map((g) => (
        <label key={g.gate_id} className="check">
          <input type="checkbox" checked={value.includes(g.gate_id)} onChange={(e) => onChange(e.target.checked ? [...value, g.gate_id] : value.filter((id) => id !== g.gate_id))} />
          <span>{g.title ?? g.name}</span>
        </label>
      ))}
    </fieldset>
  );
}

function List() {
  const { withIssuer, account } = useRuntime();
  const owner = account?.role === 'owner';
  const read = useCallback(async (issuer: IssuerClient) => {
    const groups = await issuer.listGates();
    // The owner's helpers get the owner's own groups; an organiser gives out theirs.
    return { helpers: await issuer.listHelpers(), groups: groups.filter((g) => !owner || g.organiser_id === null) };
  }, [owner]);
  const { data, reload, view } = useIssuerData(read);
  const [label, setLabel] = useState('');
  const [chosen, setChosen] = useState<Hex[]>([]);
  const [key, setKey] = useState<{ label: string; value: string } | null>(null);
  const add = useTask(async () => {
    const made = await withIssuer((i) => i.createHelper(label.trim(), chosen));
    setKey({ label: label.trim(), value: made.key });
    setLabel('');
    setChosen([]);
    await reload();
  });
  return (
    <div className="stack">
      {view}
      {key && <NewKey label={key.label} value={key.value} onDone={() => setKey(null)} />}
      <form className="panel stack" onSubmit={(e: FormEvent) => { e.preventDefault(); void add.run(); }}>
        <h2 className="h3">Add a helper</h2>
        <Field label="Name"><input required maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
        <Groups groups={data?.groups ?? []} value={chosen} onChange={setChosen} />
        <Failure error={add.error} />
        <div className="row"><Button type="submit" variant="primary" busy={add.busy} disabled={!label.trim()}>Add and show the key</Button></div>
      </form>
      {data?.helpers.length === 0 && <Empty title="No helpers">You invite everybody yourself so far.</Empty>}
      {data?.helpers.map((h) => <Row key={`${h.id}-${h.gateIds.join()}`} helper={h} groups={data.groups} reload={reload} onKey={(value) => setKey({ label: h.label, value })} />)}
    </div>
  );
}

function Row({ helper, groups, reload, onKey }: { helper: Helper; groups: IssuerGate[]; reload(): Promise<void>; onKey(value: string): void }) {
  const { withIssuer } = useRuntime();
  const [chosen, setChosen] = useState(helper.gateIds);
  const act = useTask(async (work: (issuer: IssuerClient) => Promise<void>) => {
    await withIssuer(work);
    await reload();
  });
  const changed = [...chosen].sort().join() !== [...helper.gateIds].sort().join();
  return (
    <div className="panel stack" data-helper={helper.id}>
      <div className="row row--between">
        <h2 className="h3">{helper.label}</h2>
        <Status tone={helper.suspended ? 'bad' : 'ok'}>{helper.suspended ? 'Suspended' : 'Active'}</Status>
      </div>
      <Groups groups={groups} value={chosen} onChange={setChosen} />
      <Failure error={act.error} />
      <div className="row">
        <Button small variant="line" busy={act.busy} disabled={!changed} onClick={() => void act.run(async (i) => void (await i.changeHelper(helper.id, { gateIds: chosen })))}>Save groups</Button>
        <ConfirmButton
          label={helper.suspended ? 'Let them back' : 'Suspend'}
          variant={helper.suspended ? 'line' : 'danger'}
          busy={act.busy}
          consequence={helper.suspended ? 'Their key works again.' : 'Their key stops at once. Links they already sent keep working.'}
          onConfirm={() => void act.run(async (i) => void (await i.changeHelper(helper.id, { suspended: !helper.suspended })))}
        />
        <ConfirmButton label="New access key" busy={act.busy} consequence="The old key stops at once." onConfirm={() => void act.run(async (i) => onKey((await i.replaceHelperKey(helper.id)).key))} />
      </div>
    </div>
  );
}
