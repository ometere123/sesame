'use client';
import Link from 'next/link';
import type { IssuerClient } from '@saesame/sdk';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { downloadText } from '@/components/credential';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { Button, Failure, Field, Hash, Notice, PageHead } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export function NewGate() {
  return (
    <>
      <PageHead eyebrow="For organisers" title="New group">
        Its rules are written to BNB testnet, where nobody can change them quietly. This is a test network: do not use it for anything of value.
      </PageHead>
      <IssuerOnly><Form /></IssuerOnly>
    </>
  );
}

function Form() {
  const { withIssuer } = useRuntime();
  const [origins, setOrigins] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [statement, setStatement] = useState('');
  const [resourceTitle, setResourceTitle] = useState('Member handbook');
  const [body, setBody] = useState('');
  const [actionTitle, setActionTitle] = useState('');
  const [capacity, setCapacity] = useState(10);
  const [days, setDays] = useState(30);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState('');
  const [voters, setVoters] = useState(1000);
  const [voteDays, setVoteDays] = useState(7);
  const [demoCount, setDemoCount] = useState(0);
  const [commitments, setCommitments] = useState('');
  const [created, setCreated] = useState<`0x${string}` | null>(null);

  const sites = useIssuerData(useCallback((issuer: IssuerClient) => issuer.listWebsites(), []));
  const { account } = useRuntime();
  const always = sites.data?.always;
  // Once the service has said which sites every group can use.
  useEffect(() => { if (always) setOrigins((now) => [...new Set([...always, ...now])]); }, [always]);
  const own = (sites.data?.websites ?? []).filter((w) => w.state === 'approved' && (w.organiser?.id ?? 'owner') === (account?.role === 'owner' ? 'owner' : account?.id)).map((w) => w.origin);
  const toggle = (origin: string) => setOrigins((now) => (now.includes(origin) ? now.filter((o) => o !== origin) : [...now, origin]));

  const submit = useTask(
    useCallback(async () => {
      const sdk = await import('@saesame/sdk');
      const given = commitments.split(/[\s,]+/).filter(Boolean);
      const demo = Array.from({ length: demoCount }, () => sdk.newHolderSecret());
      const members = [...given, ...demo.map((s) => sdk.commitmentOf(s).toString())];
      const name = slug(title);
      if (name.length < 3) throw new Error('Give the group a longer name.');
      const until = (count: number) => Math.floor(Date.now() / 1000) + count * 86_400;
      const choices = options.split('\n').map((o) => o.trim()).filter(Boolean);
      if (question.trim() && (choices.length < 2 || choices.length > 8 || new Set(choices).size < choices.length)) throw new Error('Give the question two to eight different answers.');
      if (question.trim() && slug(actionTitle) === 'question') throw new Error('Give the benefit another title.');
      const result = await withIssuer((issuer) =>
        issuer.createGate({
          name,
          title,
          audiences: origins,
          issuerStatement: statement,
          resources: body.trim() ? [{ id: `${name}-doc`.slice(0, 64), title: resourceTitle, audiences: origins, body }] : [],
          actions: [
            ...(actionTitle.trim() ? [{ name: slug(actionTitle), title: actionTitle, deadline: until(days), capacity }] : []),
            ...(question.trim() ? [{ name: 'question', title: question.trim(), deadline: until(voteDays), capacity: voters, choices }] : [])
          ],
          members
        })
      );
      if (demo.length) downloadText(`${name}-demo-members.json`, JSON.stringify({ gateId: result.gateId, warning: 'Fictional test members', secrets: demo.map(hex) }, null, 2));
      setCreated(result.gateId);
    }, [actionTitle, body, capacity, commitments, days, demoCount, options, origins, question, resourceTitle, statement, title, voteDays, voters, withIssuer])
  );

  if (created) {
    return (
      <Notice tone="ok" title="Your group is on its way">
        <p>The service is writing it to BNB testnet, which usually takes less than a minute. You can invite people already.</p>
        <Hash value={created} head={14} tail={10} />
        <div className="row" style={{ marginTop: 12 }}>
          <Link href={`/issuer/members#gate=${created}`} prefetch={false} className="btn btn--small btn--primary">Invite people</Link>
          <Link href={`/issuer/gates/view#gate=${created}`} prefetch={false} className="btn btn--small">Manage the group</Link>
        </div>
      </Notice>
    );
  }

  return (
    <form className="stack" style={{ maxWidth: 680 }} onSubmit={(e: FormEvent) => { e.preventDefault(); void submit.run(); }}>
      <div className="panel stack">
        <h2 className="h3">About the group</h2>
        <Field label="Name" hint="You cannot use the same one twice, or change it later.">
          <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} placeholder="Members’ research room" />
        </Field>
        <Field label="Who it is for" hint="People read this before they join. It cannot be changed later.">
          <input value={statement} onChange={(e) => setStatement(e.target.value)} required maxLength={400} placeholder="Members of the Harbour reading group" />
        </Field>
        <div className="field">
          <span>Web sites where members can use it</span>
          {origins.filter((o) => !own.includes(o)).map((o) => <code key={o}>{o}</code>)}
          {own.map((o) => <label key={o} className="check"><input type="checkbox" checked={origins.includes(o)} onChange={() => toggle(o)} /><span><code>{o}</code></span></label>)}
          <span className="small muted">Fixed once the group is made. To use your own site, <Link className="textlink" prefetch={false} href="/issuer/websites">have it allowed first</Link>.</span>
        </div>
      </div>
      <div className="panel stack">
        <h2 className="h3">Members’ content</h2>
        <Field label="Title"><input value={resourceTitle} onChange={(e) => setResourceTitle(e.target.value)} maxLength={120} /></Field>
        <Field label="Text" hint="Plain text that only members can open. You can replace it later. Leave empty for none.">
          <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={32000} />
        </Field>
      </div>
      <div className="panel stack">
        <h2 className="h3">A benefit each member can claim once</h2>
        <Field label="Title" hint="For example a seat or a voucher. Leave empty for none. It cannot be added later."><input value={actionTitle} onChange={(e) => setActionTitle(e.target.value)} maxLength={40} /></Field>
        <div className="row">
          <Field label="Places"><input type="number" min={1} max={10000} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} /></Field>
          <Field label="Open for days"><input type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} /></Field>
        </div>
      </div>
      <div className="panel stack">
        <h2 className="h3">A question each member can answer once</h2>
        <Field label="Question" hint="Leave empty for none. Members answer without their names. Nobody sees a count before it closes, and then everyone can check it."><input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={120} /></Field>
        <Field label="Answers to choose from" hint="Two to eight, one per line. They cannot be changed later.">
          <textarea value={options} onChange={(e) => setOptions(e.target.value)} maxLength={700} />
        </Field>
        <div className="row">
          <Field label="Votes at most" hint="Leave room for people who join later. It cannot be raised afterwards."><input type="number" min={1} max={1024} value={voters} onChange={(e) => setVoters(Number(e.target.value))} /></Field>
          <Field label="Vote open for days"><input type="number" min={1} max={365} value={voteDays} onChange={(e) => setVoteDays(Number(e.target.value))} /></Field>
        </div>
      </div>
      <div className="panel stack">
        <h2 className="h3">People you add now</h2>
        <p className="muted small">You can leave this as it is and invite people once the group exists.</p>
        <Field label="Fictional members" hint="For trying things out. Their cards are made in this browser and downloaded to you as a file.">
          <input type="number" min={0} max={100} value={demoCount} onChange={(e) => setDemoCount(Number(e.target.value))} />
        </Field>
        <Field label="Public card numbers" hint="Optional, one per line. Members find theirs under My card.">
          <textarea className="input--mono" value={commitments} onChange={(e) => setCommitments(e.target.value)} spellCheck={false} />
        </Field>
      </div>
      <Failure error={submit.error ?? sites.error} />
      <div className="row"><Button type="submit" variant="primary" busy={submit.busy} disabled={origins.length === 0}>Create the group</Button></div>
    </form>
  );
}
