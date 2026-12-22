'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { CredentialPanel, downloadText } from '@/components/credential';
import { Button, Empty, Failure, Field, Hash, Notice, PageHead } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

export function Credentials() {
  const { hydrated, secret, sealed, credential } = useRuntime();
  const [commitment, setCommitment] = useState('');
  const [file, setFile] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let stale = false;
    if (!secret) return setCommitment('');
    void import('@saesame/sdk').then((sdk) => !stale && setCommitment(sdk.commitmentOf(secret).toString()));
    return () => { stale = true; };
  }, [secret]);

  const restore = useTask(async () => {
    if (!file) return;
    await credential.importBackup(file, passphrase);
    setFile(null);
    setPassphrase('');
  });

  return (
    <>
      <PageHead eyebrow="Credential management" title="Your credential">
        One secret on this device, encrypted with your passphrase. Issuers only ever see its commitment.
      </PageHead>
      <div className="stack" style={{ maxWidth: 680 }}>
        <CredentialPanel />
        {commitment && (
          <div className="panel stack">
            <h2 className="h3">Public commitment</h2>
            <p className="muted small">Give this to an issuer who wants to add you directly. It reveals nothing about the secret, but the issuer will know it is yours.</p>
            <Hash value={commitment} head={18} tail={12} />
          </div>
        )}
        {hydrated && !sealed && !secret && <Empty title="Nothing stored yet">Create a credential above, or restore one from a backup below.</Empty>}

        <div className="panel stack">
          <h2 className="h3">Backup</h2>
          <div className="row">
            <Button variant="line" disabled={!sealed} onClick={() => sealed && downloadText('saesame-credential.json', JSON.stringify(sealed, null, 2))}>Download encrypted backup</Button>
          </div>
        </div>

        <form className="panel stack" onSubmit={(e: FormEvent) => { e.preventDefault(); void restore.run(); }}>
          <h2 className="h3">Restore from a backup</h2>
          <p className="muted small">This replaces the credential stored on this device.</p>
          <Field label="Backup file">
            <input type="file" accept="application/json" onChange={(e) => { void e.target.files?.[0]?.text().then(setFile); }} />
          </Field>
          <Field label="Its passphrase">
            <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password" />
          </Field>
          <Failure error={restore.error} />
          <div className="row"><Button type="submit" variant="primary" busy={restore.busy} disabled={!file || !passphrase}>Restore</Button></div>
        </form>

        {sealed && (
          <div className="panel stack">
            <h2 className="h3">Remove from this device</h2>
            {confirming ? (
              <Notice tone="error" title="This cannot be undone">
                Without a backup, the membership tied to this credential is lost.
                <div className="row" style={{ marginTop: 10 }}>
                  <Button small variant="danger" onClick={() => { credential.remove(); setConfirming(false); }}>Delete the credential</Button>
                  <Button small variant="line" onClick={() => setConfirming(false)}>Keep it</Button>
                </div>
              </Notice>
            ) : (
              <div className="row"><Button variant="danger" onClick={() => setConfirming(true)}>Delete…</Button></div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
