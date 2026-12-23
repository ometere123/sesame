'use client';
import type { ResourceView } from '@saesame/sdk';
import Link from 'next/link';
import { useState } from 'react';
import { RequireTunnel } from '@/components/connection';
import { Button, Empty, Failure, Notice, PageHead } from '@/components/ui';
import { useNow, useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { withoutTitle } from '@/lib/text';

export function Access() {
  const { access, withClient, setAccess } = useRuntime();
  const [open, setOpen] = useState<ResourceView | null>(null);
  const now = useNow();
  const left = access ? Math.ceil(access.expiresAt - now / 1000) : 0;

  const read = useTask(async (id: string) => {
    if (!access) return;
    setOpen(null);
    setOpen(await withClient((client) => client.fetchResource(access, id)));
  });

  return (
    <>
      <PageHead eyebrow="Visit" title="Members’ content">
        Opened only for somebody who has just proved membership, and fetched through Nym. It has no public address.
      </PageHead>
      <RequireTunnel>
        {!access || left <= 0 ? (
          <Empty title={access ? 'Your access has run out' : 'Not open yet'} action={<Link href="/verify" prefetch={false} className="btn btn--primary">Prove membership <span className="arrow">→</span></Link>}>
            {access ? 'It lasts five minutes on purpose and is never stored. Prove again to go on.' : 'Show that you are a member first. What you get in return names no one.'}
          </Empty>
        ) : (
          <div className="stack">
            <Notice tone="ok" title={`Open for ${left} more seconds`}>
              If the organiser changes the group before then, it closes at once.
              <div style={{ marginTop: 8 }}><Button small variant="line" onClick={() => { setAccess(null); setOpen(null); }}>End access now</Button></div>
            </Notice>
            {access.resources.length === 0 && <Empty title="Nothing to read here">This group has no content for this web site.</Empty>}
            {access.resources.map((resource) => (
              <div key={resource.id} className="panel stack">
                <div className="row row--between">
                  <h2 className="h3">{resource.title}</h2>
                  <Button small variant="primary" busy={read.busy} onClick={() => void read.run(resource.id)}>Open through Nym</Button>
                </div>
                {open?.id === resource.id && <p style={{ whiteSpace: 'pre-wrap' }}>{withoutTitle(open)}</p>}
              </div>
            ))}
            <Failure error={read.error} />
          </div>
        )}
      </RequireTunnel>
    </>
  );
}
