'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { RequireTunnel } from '@/components/connection';
import { CredentialPanel, downloadText } from '@/components/credential';
import { Button, Failure, Field, Notice, PageHead, Status } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

type Hex = `0x${string}`;

export function Onboarding() {
  const { secret, sealed, withClient } = useRuntime();
  const [invite, setInvite] = useState('');
  const [enrolled, setEnrolled] = useState<Hex | null>(null);

  const enroll = useTask(async () => {
    if (!secret) return;
    const result = await withClient((client) => client.enroll({ invite: invite.trim(), secret }));
    setEnrolled(result.gateId);
    setInvite('');
  });

  return (
    <>
      <PageHead eyebrow="Holder onboarding" title="Join a gate in three steps">
        No account, no email, no wallet. You need a passphrase and, to join a real group, an invitation from its issuer.
      </PageHead>
      <div className="stack" style={{ maxWidth: 680 }}>
        <div className="row row--between"><h2 className="h3">1 · Create your credential</h2>{secret && <Status tone="ok">Done</Status>}</div>
        <CredentialPanel />

        <div className="row row--between" style={{ paddingTop: 20 }}><h2 className="h3">2 · Back it up</h2></div>
        <div className="panel stack">
          <p className="muted">The backup is the same encrypted file stored here. Without it and your passphrase, clearing this browser ends your membership.</p>
          <div className="row">
            <Button variant="line" disabled={!sealed} onClick={() => sealed && downloadText('saesame-credential.json', JSON.stringify(sealed, null, 2))}>Download encrypted backup</Button>
          </div>
        </div>

        <div className="row row--between" style={{ paddingTop: 20 }}><h2 className="h3">3 · Redeem your invitation</h2>{enrolled && <Status tone="busy">Waiting for the issuer to publish</Status>}</div>
        <RequireTunnel>
          <form className="panel stack" onSubmit={(e: FormEvent) => { e.preventDefault(); void enroll.run(); }}>
            <Field label="Invitation code" hint="Sent to you by the issuer. It works once. The issuer can link it to the commitment it enrols.">
              <input className="input--mono" value={invite} onChange={(e) => setInvite(e.target.value)} autoComplete="off" spellCheck={false} />
            </Field>
            <Failure error={enroll.error} />
            <div className="row">
              <Button type="submit" variant="primary" busy={enroll.busy} disabled={!secret || !invite}>Enrol</Button>
              {!secret && <span className="small muted">Unlock a credential first.</span>}
            </div>
            {enrolled && (
              <Notice tone="ok" title="Enrolment received">
                You can verify once the issuer publishes the next group. Keep this gate address:
                <div><Link className="textlink mono small" prefetch={false} href={`/verify#gate=${enrolled}`}>/verify#gate={enrolled.slice(0, 14)}…</Link></div>
              </Notice>
            )}
          </form>
        </RequireTunnel>
        <p className="small muted">Just looking? <Link className="textlink" prefetch={false} href="/verify">Use a demo member instead →</Link></p>
      </div>
    </>
  );
}
