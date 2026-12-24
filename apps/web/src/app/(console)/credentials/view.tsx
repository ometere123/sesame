'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { BackupButton, CredentialPanel } from '@/components/credential';
import { JoinedGroups } from '@/components/joined';
import { Button, Empty, Failure, Field, Hash, Notice, PageHead } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

export function Credentials() {
  const { hydrated, secret, sealed, borrowed, hasBackup, credential } = useRuntime();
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
      <PageHead eyebrow="My card" title="Your card">
        One card opens every group you join. It is kept on this device, encrypted with your passphrase, and has no name on it.
      </PageHead>
      <div className="stack" style={{ maxWidth: 680 }}>
        <CredentialPanel />
        <JoinedGroups />
        {commitment && !borrowed && (
          <div className="panel stack">
            <h2 className="h3">Public card number</h2>
            <p className="muted small">Give this to an organiser who wants to add you without an invitation. It opens nothing, but they will know that this number is yours.</p>
            <Hash value={commitment} head={18} tail={12} />
          </div>
        )}
        {hydrated && !sealed && !secret && <Empty title="Nothing stored yet">Make a card above, or restore one from a backup below.</Empty>}

        <div className="panel stack">
          <h2 className="h3">Backup</h2>
          <div className="row">
            <BackupButton />
            <span className="small muted">{hasBackup ? 'You have downloaded this card, or restored it from a file.' : 'Not downloaded from this browser yet.'}</span>
          </div>
        </div>

        <form className="panel stack" onSubmit={(e: FormEvent) => { e.preventDefault(); void restore.run(); }}>
          <h2 className="h3">Restore from a backup</h2>
          <p className="muted small">For a new device or browser. It replaces the card stored here.</p>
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
                Without a backup, every membership of this card is lost.
                <div className="row" style={{ marginTop: 10 }}>
                  <Button small variant="danger" onClick={() => { credential.remove(); setConfirming(false); }}>Delete the card</Button>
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
