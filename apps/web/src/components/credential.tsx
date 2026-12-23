'use client';
import { useState, type FormEvent } from 'react';
import demo from '@/lib/demo.json';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { Button, Failure, Field, Notice, Status } from './ui';

export function downloadText(name: string, text: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function BackupButton({ variant = 'line', onSaved }: { variant?: 'line' | 'primary'; onSaved?(): void }) {
  const { sealed, credential } = useRuntime();
  return (
    <Button
      variant={variant}
      disabled={!sealed}
      onClick={() => {
        downloadText('saesame-card.json', credential.backup());
        onSaved?.();
      }}
    >
      Download encrypted backup
    </Button>
  );
}

/** Get an unlocked card: unlock the saved one, make a new one, or borrow a shared demo card. */
export function CredentialPanel({ allowDemo = true }: { allowDemo?: boolean }) {
  const { hydrated, secret, sealed, borrowed, credential } = useRuntime();
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const demoMembers = demo.credentials as Array<{ label: string; secret: string }>;

  const submit = useTask(async () => {
    if (sealed) await credential.unlock(passphrase);
    else {
      if (passphrase !== confirm) throw new Error('The two passphrases do not match.');
      await credential.create(passphrase);
    }
    setPassphrase('');
    setConfirm('');
  });

  if (!hydrated) return <div className="panel muted">Reading this device…</div>;

  if (secret) {
    return (
      <div className="panel row row--between">
        <div>
          <Status tone="ok">{borrowed ? 'Demo card unlocked' : 'Card unlocked'}</Status>
          <p className="small muted" style={{ marginTop: 4 }}>{borrowed ? 'It is public and shared by every visitor.' : 'Its secret is in this tab’s memory only.'}</p>
        </div>
        <Button small variant="line" onClick={() => credential.lock()}>Lock</Button>
      </div>
    );
  }

  return (
    <form
      className="panel stack"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void submit.run();
      }}
    >
      <h2 className="h3">{sealed ? 'Unlock your card' : 'Make your card'}</h2>
      <p className="muted small">
        {sealed
          ? 'It is stored encrypted on this device. The passphrase never leaves your browser.'
          : 'A card is a random secret made here and stored encrypted with your passphrase. It has no name on it. Nobody can get it back for you, so download a backup afterwards.'}
      </p>
      <Field label="Passphrase" hint={sealed ? undefined : 'At least 8 characters.'}>
        <input type="password" value={passphrase} minLength={8} required autoComplete={sealed ? 'current-password' : 'new-password'} onChange={(e) => setPassphrase(e.target.value)} />
      </Field>
      {!sealed && (
        <Field label="Repeat passphrase">
          <input type="password" value={confirm} minLength={8} required autoComplete="new-password" onChange={(e) => setConfirm(e.target.value)} />
        </Field>
      )}
      <Failure error={submit.error} />
      <div className="row">
        <Button type="submit" variant="primary" busy={submit.busy}>{sealed ? 'Unlock' : 'Make my card'}</Button>
      </div>
      {allowDemo && demoMembers.length > 0 && (
        <Notice tone="warn" title="Or borrow a demo card">
          These cards are public and fictional, shared by every visitor. Use them to look around. Another visitor may already have claimed with one.
          <div className="row" style={{ marginTop: 10 }}>
            {demoMembers.slice(0, 4).map((member) => (
              <Button key={member.label} small variant="line" onClick={() => void credential.useDemo(member.secret)}>{member.label}</Button>
            ))}
          </div>
        </Notice>
      )}
    </form>
  );
}
