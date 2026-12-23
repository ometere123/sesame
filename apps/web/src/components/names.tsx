'use client';
import { useState, type FormEvent } from 'react';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { downloadText } from './credential';
import { Button, Failure, Field, Notice, Status } from './ui';

/** Unlocks, moves and explains the names an organiser keeps for themselves. */
export function NamesPanel() {
  const { names } = useRuntime();
  const [passphrase, setPassphrase] = useState('');
  const [file, setFile] = useState<string | null>(null);
  const [filePassphrase, setFilePassphrase] = useState('');
  const [taken, setTaken] = useState<number | null>(null);
  const open = useTask(async () => {
    await (names.exists ? names.unlock(passphrase) : names.create(passphrase));
    setPassphrase('');
  });
  const take = useTask(async () => {
    if (!file) return;
    setTaken(null);
    setTaken(await names.take(file, filePassphrase));
    setFile(null);
    setFilePassphrase('');
  });

  return (
    <div className="panel stack">
      <div className="row row--between">
        <h2 className="h3">Private names</h2>
        {names.all && <Status tone="ok">Unlocked in this tab</Status>}
      </div>
      <p className="muted small">
        Write down who each invitation is for. The names are encrypted in this browser and never sent to the service, which knows people only by a random number. It cannot show them to you elsewhere: to move them, download the file.
      </p>
      {names.all ? (
        <div className="row">
          <Button small variant="line" onClick={() => downloadText('saesame-names.json', names.file())}>Download encrypted names</Button>
          <span className="small muted">{Object.keys(names.all).length} kept here. The file opens with the same passphrase.</span>
        </div>
      ) : (
        <form className="row row--fields" onSubmit={(e: FormEvent) => { e.preventDefault(); void open.run(); }}>
          <Field label={names.exists ? 'Passphrase for the names' : 'Choose a passphrase for the names'}>
            <input type="password" minLength={8} required value={passphrase} autoComplete="off" onChange={(e) => setPassphrase(e.target.value)} />
          </Field>
          <Button type="submit" variant="line" busy={open.busy}>{names.exists ? 'Unlock names' : 'Start keeping names'}</Button>
        </form>
      )}
      <Failure error={open.error} />
      {(names.all || !names.exists) && (
        <details className="setup">
          <summary>Add names from a file</summary>
          <form className="row row--fields" onSubmit={(e: FormEvent) => { e.preventDefault(); void take.run(); }}>
            <Field label="File of names">
              <input type="file" accept="application/json" onChange={(e) => { void e.target.files?.[0]?.text().then(setFile); }} />
            </Field>
            <Field label="Passphrase of the file">
              <input type="password" required value={filePassphrase} autoComplete="off" onChange={(e) => setFilePassphrase(e.target.value)} />
            </Field>
            <Button type="submit" variant="line" busy={take.busy} disabled={!file}>Add names</Button>
          </form>
        </details>
      )}
      <Failure error={take.error} />
      {taken !== null && <Notice tone="ok">{taken} {taken === 1 ? 'name' : 'names'} added.</Notice>}
    </div>
  );
}
