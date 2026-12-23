'use client';
import type { IssuerClient, Website } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback, useState, type FormEvent } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { Button, ConfirmButton, Empty, Failure, Field, PageHead, Status } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

const STATE = { waiting: ['warn', 'Waiting for an answer'], approved: ['ok', 'Allowed'], refused: ['bad', 'Not allowed'] } as const;

export function Websites() {
  return (
    <>
      <PageHead eyebrow="For organisers" title="Web sites">
        Members can use a group on your own web site. It has to be allowed here first, and you choose it when you make the group.
      </PageHead>
      <IssuerOnly roles={['owner', 'organiser']}><List /></IssuerOnly>
    </>
  );
}

function List() {
  const { withIssuer, account } = useRuntime();
  const owner = account?.role === 'owner';
  const { data, reload, view } = useIssuerData(useCallback((issuer: IssuerClient) => issuer.listWebsites(), []));
  const [address, setAddress] = useState('');
  const ask = useTask(async () => {
    // People paste the address of a page. Only the site counts.
    let origin = address.trim();
    try {
      origin = new URL(/^https?:/.test(origin) ? origin : `https://${origin}`).origin;
    } catch {
      // The service says what is wrong with it.
    }
    await withIssuer((i) => i.requestWebsite(origin));
    setAddress('');
    await reload();
  });
  return (
    <div className="stack">
      {view}
      <form className="panel stack" onSubmit={(e: FormEvent) => { e.preventDefault(); void ask.run(); }}>
        <h2 className="h3">{owner ? 'Allow a web site for your own groups' : 'Ask for your web site'}</h2>
        <Field label="Address" hint="For example https://members.example.org. While you build it, http://localhost with a port works too.">
          <input required maxLength={200} value={address} spellCheck={false} autoComplete="off" onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <div className="row"><Button type="submit" variant="primary" busy={ask.busy}>{owner ? 'Allow it' : 'Ask'}</Button></div>
        <p className="small muted">A group’s web sites are fixed when it is made. A group that exists already cannot get a new one. How to build the site: <Link className="textlink" prefetch={false} href="/developers/quickstart">quickstart</Link>.</p>
        <Failure error={ask.error} />
      </form>
      {data?.websites.length === 0 && <Empty title="No other web sites">Groups can be used on {data.always.join(' and ')}.</Empty>}
      {data?.websites.map((site) => <Row key={site.id} site={site} owner={owner} reload={reload} />)}
    </div>
  );
}

function Row({ site, owner, reload }: { site: Website; owner: boolean; reload(): Promise<void> }) {
  const { withIssuer } = useRuntime();
  const decide = useTask(async (state: 'approved' | 'refused') => {
    await withIssuer((i) => i.decideWebsite(site.id, state));
    await reload();
  });
  const [tone, label] = STATE[site.state];
  return (
    <div className="panel stack" data-website={site.origin}>
      <div className="row row--between"><h2 className="h3 mono">{site.origin}</h2><Status tone={tone}>{label}</Status></div>
      {owner && <p className="small muted">{site.organiser ? `For the groups of ${site.organiser.label}` : 'For your own groups'}</p>}
      {owner && (
        <div className="row">
          {site.state !== 'approved' && <ConfirmButton label="Allow" busy={decide.busy} consequence="Whoever runs that site can show members’ content to members who use it there. Check that you know them." onConfirm={() => void decide.run('approved')} />}
          {site.state !== 'refused' && <ConfirmButton label={site.state === 'approved' ? 'Stop allowing it' : 'Refuse'} variant="danger" busy={decide.busy} consequence="Members can no longer use these groups on that site, from now on." onConfirm={() => void decide.run('refused')} />}
        </div>
      )}
      <Failure error={decide.error} />
    </div>
  );
}
