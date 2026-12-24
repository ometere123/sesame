'use client';
import type { IssuerClient } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { Button, Empty, PageHead, Status } from '@/components/ui';
import { people } from '@/lib/text';

export function Gates() {
  return (
    <>
      <PageHead eyebrow="For organisers" title="Groups">
        A group has members, content only they can open, and benefits each of them can claim once.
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
        <Link href="/issuer/gates/new" prefetch={false} className="btn btn--primary">New group</Link>
        <Button variant="line" busy={busy} onClick={() => void reload()}>Refresh</Button>
      </div>
      {view}
      {data?.length === 0 && <Empty title="No groups yet">Make your first one, then invite people.</Empty>}
      {data?.map((group) => (
        <div key={group.gate_id} className="panel stack">
          <div className="row row--between">
            <h2 className="h3">{group.title ?? group.name}</h2>
            {!group.anchored_epoch && <Status tone="busy">On its way to BNB testnet</Status>}
          </div>
          <p className="muted small">
            {people(group.active_members ?? 0)} in the group{group.waiting ? `, ${group.waiting} waiting` : ''}
          </p>
          <div className="row">
            <Link href={`/issuer/members#gate=${group.gate_id}`} prefetch={false} className="btn btn--small btn--primary">Members and invitations</Link>
            <Link href={`/issuer/gates/view#gate=${group.gate_id}`} prefetch={false} className="btn btn--small">Manage</Link>
          </div>
        </div>
      ))}
    </div>
  );
}
