'use client';
import type { IssuerClient } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { Button, Empty, Hash, PageHead } from '@/components/ui';

export function Gates() {
  return (
    <>
      <PageHead eyebrow="Gate management" title="Your gates">
        A gate is a group, a policy, some content and optional one-use actions. Its root and policy hash live on BNB testnet.
      </PageHead>
      <IssuerOnly><List /></IssuerOnly>
    </>
  );
}

function List() {
  const read = useCallback((issuer: IssuerClient) => issuer.listGates(), []);
  const { data, reload, busy, view } = useIssuerData(read);
  return (
    <div className="stack">
      <div className="row">
        <Link href="/issuer/gates/new" prefetch={false} className="btn btn--primary">Create a gate</Link>
        <Button variant="line" busy={busy} onClick={() => void reload()}>Refresh</Button>
      </div>
      {view}
      {data?.length === 0 && <Empty title="No gates yet">Create your first gate to start admitting members.</Empty>}
      {data?.map((gate) => (
        <div key={gate.gate_id} className="panel stack">
          <div className="row row--between">
            <h2 className="h3">{gate.name}</h2>
            <Hash value={gate.gate_id} />
          </div>
          <p className="muted small">
            {gate.active_members} active, {gate.revoked_members} revoked ·{' '}
            {gate.anchored_epoch ? `epoch ${gate.anchored_epoch} is on chain` : 'waiting for the chain'}
          </p>
          <div className="row">
            <Link href={`/issuer/gates/view#gate=${gate.gate_id}`} prefetch={false} className="btn btn--small btn--primary">Manage</Link>
            <Link href={`/issuer/members#gate=${gate.gate_id}`} prefetch={false} className="btn btn--small">Members</Link>
            <Link href={`/verify#gate=${gate.gate_id}`} prefetch={false} className="btn btn--small">Open as holder</Link>
          </div>
        </div>
      ))}
    </div>
  );
}
