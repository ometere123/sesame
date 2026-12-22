'use client';
import type { GateInfo } from '@saesame/sdk';
import { useEffect, useState, type FormEvent } from 'react';
import demo from '@/lib/demo.json';
import { isGateId, useFragmentGate, useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { readRecentGates, rememberGate } from '@/lib/storage';
import { Button, ExplorerLink, Failure, Field, Hash, Status } from './ui';

export function useGate() {
  const [gateId, setGateId] = useFragmentGate();
  const [gate, setGate] = useState<GateInfo | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const { withClient, status } = useRuntime();
  useEffect(() => setRecent(readRecentGates()), []);

  const load = useTask(async (id: string) => {
    setGate(null);
    if (!isGateId(id)) throw new Error('A gate identifier is 0x followed by 64 hexadecimal characters.');
    const info = await withClient((client) => client.readGate(id));
    setGate(info);
    rememberGate(id);
    setRecent(readRecentGates());
    window.history.replaceState(null, '', `#gate=${id}`);
  });

  return { gateId, setGateId, gate, load, recent, ready: status === 'ready' };
}

export function GatePicker({ state }: { state: ReturnType<typeof useGate> }) {
  const { gateId, setGateId, load, recent } = state;
  return (
    <form
      className="panel stack"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void load.run(gateId.trim());
      }}
    >
      <Field label="Gate identifier" hint="It stays after the # in the address bar, so the web host never receives it.">
        <input className="input--mono" value={gateId} onChange={(e) => setGateId(e.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" list="recent-gates" />
      </Field>
      <datalist id="recent-gates">{recent.map((g) => <option key={g} value={g} />)}</datalist>
      <Failure error={load.error} />
      <div className="row">
        <Button type="submit" variant="primary" busy={load.busy} disabled={!gateId}>Read gate</Button>
        {demo.gateId && <Button variant="line" onClick={() => { setGateId(demo.gateId!); void load.run(demo.gateId!); }}>Use the demo gate</Button>}
      </div>
    </form>
  );
}

export function GateSummary({ gate }: { gate: GateInfo }) {
  return (
    <div className="panel stack">
      <div className="row row--between">
        <h2 className="h3">{gate.policy.name}</h2>
        {gate.paused ? <Status tone="bad">Paused</Status> : <Status tone="ok">Open</Status>}
      </div>
      <p className="muted">{gate.policy.issuerStatement}</p>
      <dl className="kv">
        <dt>Issuer</dt>
        <dd><ExplorerLink kind="address" value={gate.issuer} /></dd>
        <dt>Group root, epoch {gate.epoch}</dt>
        <dd><Hash value={`0x${gate.root.toString(16)}`} /></dd>
        <dt>Policy hash</dt>
        <dd><Hash value={gate.policyHash} /></dd>
        <dt>Read at block</dt>
        <dd className="mono">{gate.blockNumber.toString()} (finalized)</dd>
      </dl>
    </div>
  );
}
