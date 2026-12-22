'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { downloadText } from '@/components/credential';
import { IssuerOnly } from '@/components/issuer';
import { Button, Failure, Field, Hash, Notice, PageHead } from '@/components/ui';
import { DEPLOYMENT } from '@/lib/deployment';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export function NewGate() {
  return (
    <>
      <PageHead eyebrow="Gate creation" title="Create a gate">
        Publishing writes the group root and policy hash to BNB testnet. Use fictional data: this is a test network.
      </PageHead>
      <IssuerOnly><Form /></IssuerOnly>
    </>
  );
}

function Form() {
  const { withIssuer } = useRuntime();
  const [origins, setOrigins] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [statement, setStatement] = useState('Test gate. All members are fictional.');
  const [resourceTitle, setResourceTitle] = useState('Member handbook');
  const [body, setBody] = useState('');
  const [actionTitle, setActionTitle] = useState('Workshop seat');
  const [capacity, setCapacity] = useState(10);
  const [days, setDays] = useState(30);
  const [demoCount, setDemoCount] = useState(20);
  const [commitments, setCommitments] = useState('');
  const [created, setCreated] = useState<`0x${string}` | null>(null);

  useEffect(() => setOrigins([...new Set([window.location.origin, DEPLOYMENT.consumerOrigin])]), []);

  const submit = useTask(
    useCallback(async () => {
      const sdk = await import('@saesame/sdk');
      const given = commitments.split(/[\s,]+/).filter(Boolean);
      const demo = Array.from({ length: demoCount }, () => sdk.newHolderSecret());
      const members = [...given, ...demo.map((s) => sdk.commitmentOf(s).toString())];
      if (members.length === 0) throw new Error('Add at least one member commitment.');
      const name = slug(title);
      if (name.length < 3) throw new Error('Give the gate a longer title.');
      const result = await withIssuer((issuer) =>
        issuer.createGate({
          name,
          title,
          audiences: origins,
          issuerStatement: statement,
          resources: body.trim() ? [{ id: `${name}-doc`.slice(0, 64), title: resourceTitle, audiences: origins, body }] : [],
          actions: actionTitle.trim() ? [{ name: slug(actionTitle), title: actionTitle, deadline: Math.floor(Date.now() / 1000) + days * 86_400, capacity }] : [],
          members
        })
      );
      if (demo.length) downloadText(`${name}-demo-members.json`, JSON.stringify({ gateId: result.gateId, warning: 'Fictional test members', secrets: demo.map(hex) }, null, 2));
      setCreated(result.gateId);
    }, [actionTitle, body, capacity, commitments, days, demoCount, origins, resourceTitle, statement, title, withIssuer])
  );

  if (created) {
    return (
      <Notice tone="ok" title="Gate submitted">
        <p>The relayer is writing it to BNB testnet. It can be used once the transaction is final, usually within a minute.</p>
        <Hash value={created} head={14} tail={10} />
        <div className="row" style={{ marginTop: 12 }}>
          <Link href="/issuer" prefetch={false} className="btn btn--small">Watch the transaction</Link>
          <Link href={`/verify#gate=${created}`} prefetch={false} className="btn btn--small">Open as holder</Link>
        </div>
      </Notice>
    );
  }

  return (
    <form className="stack" style={{ maxWidth: 680 }} onSubmit={(e: FormEvent) => { e.preventDefault(); void submit.run(); }}>
      <div className="panel stack">
        <h2 className="h3">Policy</h2>
        <Field label="Title" hint="Must be new: the identifier is derived from it.">
          <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} placeholder="Members’ research room" />
        </Field>
        <Field label="Who decides eligibility" hint="Shown to holders before they enrol.">
          <input value={statement} onChange={(e) => setStatement(e.target.value)} required maxLength={400} />
        </Field>
        <div className="field">
          <span>Applications allowed to request access</span>
          {origins.map((o) => <code key={o}>{o}</code>)}
        </div>
      </div>
      <div className="panel stack">
        <h2 className="h3">Protected content</h2>
        <Field label="Title"><input value={resourceTitle} onChange={(e) => setResourceTitle(e.target.value)} maxLength={120} /></Field>
        <Field label="Text" hint="Plain text, stored privately, served only against a current proof. Leave empty for none.">
          <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={32000} />
        </Field>
      </div>
      <div className="panel stack">
        <h2 className="h3">One-use action</h2>
        <Field label="Title" hint="Leave empty for none."><input value={actionTitle} onChange={(e) => setActionTitle(e.target.value)} maxLength={40} /></Field>
        <div className="row">
          <Field label="Places"><input type="number" min={1} max={10000} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} /></Field>
          <Field label="Open for days"><input type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} /></Field>
        </div>
      </div>
      <div className="panel stack">
        <h2 className="h3">Initial members</h2>
        <Field label="Fictional demo members to generate" hint="Their secrets are made in this browser and downloaded to you as a file.">
          <input type="number" min={0} max={100} value={demoCount} onChange={(e) => setDemoCount(Number(e.target.value))} />
        </Field>
        <Field label="Commitments from real holders" hint="Optional, one per line. You can also invite people later.">
          <textarea className="input--mono" value={commitments} onChange={(e) => setCommitments(e.target.value)} spellCheck={false} />
        </Field>
      </div>
      <Failure error={submit.error} />
      <div className="row"><Button type="submit" variant="primary" busy={submit.busy}>Publish to BNB testnet</Button></div>
    </form>
  );
}
