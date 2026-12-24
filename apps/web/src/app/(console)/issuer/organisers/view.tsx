'use client';
import type { IssuerClient, Limits, Organiser } from '@saesame/sdk';
import { useCallback, useState, type FormEvent } from 'react';
import { IssuerOnly, NewKey, useIssuerData } from '@/components/issuer';
import { Button, ConfirmButton, Empty, Failure, Field, PageHead, Status } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { Used } from '../view';

const START: Limits = { groups: 3, publicationsPerDay: 10, claims: 300 };

export function Organisers() {
  return (
    <>
      <PageHead eyebrow="You run this service" title="Organisers">
        Each runs their own groups with their own access key, and sees nobody else’s. You pay the network fees, so you set how much they can use.
      </PageHead>
      <IssuerOnly roles={['owner']}><List /></IssuerOnly>
    </>
  );
}

function LimitFields({ value, onChange }: { value: Limits; onChange(next: Limits): void }) {
  const field = (key: keyof Limits, label: string, max: number) => (
    <Field label={label}><input type="number" min={0} max={max} required value={value[key]} onChange={(e) => onChange({ ...value, [key]: Number(e.target.value) })} /></Field>
  );
  return <>{field('groups', 'Groups', 1000)}{field('publicationsPerDay', 'Updates a day', 1000)}{field('claims', 'Places to claim', 1_000_000)}</>;
}

function List() {
  const { withIssuer } = useRuntime();
  const read = useCallback((issuer: IssuerClient) => issuer.listOrganisers(), []);
  const { data, reload, view } = useIssuerData(read);
  const [label, setLabel] = useState('');
  const [limits, setLimits] = useState(START);
  const [key, setKey] = useState<{ label: string; value: string } | null>(null);
  const add = useTask(async () => {
    const made = await withIssuer((i) => i.createOrganiser(label.trim(), limits));
    setKey({ label: label.trim(), value: made.key });
    setLabel('');
    await reload();
  });
  return (
    <div className="stack">
      {view}
      {key && <NewKey label={key.label} value={key.value} onDone={() => setKey(null)} />}
      <form className="panel stack" onSubmit={(e: FormEvent) => { e.preventDefault(); void add.run(); }}>
        <h2 className="h3">Add an organiser</h2>
        <div className="row row--fields">
          <Field label="Name"><input required maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
          <LimitFields value={limits} onChange={setLimits} />
          <Button type="submit" variant="primary" busy={add.busy} disabled={!label.trim()}>Add and show the key</Button>
        </div>
        <p className="small muted">A group’s places count from the day it is made. An update is anything that changes its members or pauses it.</p>
        <Failure error={add.error} />
      </form>
      {data?.length === 0 && <Empty title="No organisers">So far only you run groups here.</Empty>}
      {data?.map((o) => <Row key={o.id} organiser={o} reload={reload} onKey={(value) => setKey({ label: o.label, value })} />)}
    </div>
  );
}

function Row({ organiser, reload, onKey }: { organiser: Organiser; reload(): Promise<void>; onKey(value: string): void }) {
  const { withIssuer } = useRuntime();
  const [limits, setLimits] = useState(organiser.limits);
  const act = useTask(async (work: (issuer: IssuerClient) => Promise<void>) => {
    await withIssuer(work);
    await reload();
  });
  const changed = (Object.keys(limits) as Array<keyof Limits>).some((k) => limits[k] !== organiser.limits[k]);
  return (
    <div className="panel stack" data-organiser={organiser.id}>
      <div className="row row--between">
        <h2 className="h3">{organiser.label}</h2>
        <Status tone={organiser.suspended ? 'bad' : 'ok'}>{organiser.suspended ? 'Suspended' : 'Active'}</Status>
      </div>
      <Used limits={organiser.limits} used={organiser.used} />
      <details className="setup">
        <summary>Change the limits</summary>
        <div className="row row--fields">
          <LimitFields value={limits} onChange={setLimits} />
          <Button variant="line" busy={act.busy} disabled={!changed} onClick={() => void act.run(async (i) => void (await i.changeOrganiser(organiser.id, { limits })))}>Save</Button>
        </div>
        <p className="small muted">A lower limit removes nothing that exists. It only stops more.</p>
      </details>
      <Failure error={act.error} />
      <div className="row">
        <ConfirmButton
          label={organiser.suspended ? 'Let them back' : 'Suspend'}
          variant={organiser.suspended ? 'line' : 'danger'}
          busy={act.busy}
          consequence={organiser.suspended ? 'Their key and those of their helpers work again.' : 'Their key and those of their helpers stop at once. Their groups and members stay as they are.'}
          onConfirm={() => void act.run(async (i) => void (await i.changeOrganiser(organiser.id, { suspended: !organiser.suspended })))}
        />
        <ConfirmButton label="New access key" busy={act.busy} consequence="The old key stops at once." onConfirm={() => void act.run(async (i) => onKey((await i.replaceOrganiserKey(organiser.id)).key))} />
      </div>
    </div>
  );
}
