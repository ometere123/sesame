'use client';
/**
 * Something real to do while the visitor's own group is written to the chain: the same proof and
 * the same kind of note, with a card that is published in this site's source. It leaves the shared
 * group's one-use action alone, because one visitor would use it up for the next.
 */
import { useEffect, useRef, useState } from 'react';
import { Button, Failure, Status } from '@/components/ui';
import demo from '@/lib/demo.json';
import { explain, type Explained } from '@/lib/errors';
import { useRuntime } from '@/lib/runtime';
import { withoutTitle } from '@/lib/text';

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));

/** With `auto` the note opens by itself, once, as part of a run of every step. */
export function SharedGate({ waiting, full = false, auto = false }: { waiting: boolean; full?: boolean; auto?: boolean }) {
  const { withClient } = useRuntime();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ title: string; body: string } | null>(null);
  const [error, setError] = useState<Explained | null>(null);

  async function open() {
    setBusy('Proving on this device…');
    setError(null);
    try {
      // Any of the public cards will do. Picking one at random spreads visitors over them.
      const card = demo.credentials[crypto.getRandomValues(new Uint8Array(1))[0]! % demo.credentials.length]!;
      const grant = await withClient((client) => client.proveAccess({ gateId: demo.gateId as `0x${string}`, secret: bytes(card.secret), onProving: () => setBusy('Proving on this device…') }));
      setBusy('Opening the note…');
      setNote(await withClient((client) => client.fetchResource(grant, grant.resources[0]!.id)));
    } catch (cause) {
      setError(explain(cause));
    } finally {
      setBusy(null);
    }
  }

  const opened = useRef(false);
  useEffect(() => {
    if (!auto || !waiting || opened.current) return;
    opened.current = true;
    void open();
  });

  // Offered while there is something to wait for, or when the demo has no place for another group. What was opened stays readable.
  if (!waiting && !full && !note && !busy) return null;
  return (
    <section className="demo__shared" aria-label="Shared demo group">
      <Status tone="idle">Shared with every visitor</Status>
      <h3>{full ? 'You can still open a note with a shared card' : 'While you wait, open a note with a shared card'}</h3>
      <p className="small muted">This card is published on this site, so anyone can use it and it says nothing about you. The proof and the note are real.{!full && ' Your own group is still being made.'}</p>
      <div aria-live="polite">
        {busy && <p className="small"><span className="spinner" aria-hidden="true" /> {busy}</p>}
        {note && <p className="demo__result">Accepted: the shared card is in the shared group, and the service was not told which card it was.</p>}
      </div>
      {note ? (
        <figure className="demo__note">
          <figcaption>{note.title}</figcaption>
          <pre tabIndex={0}>{withoutTitle(note)}</pre>
        </figure>
      ) : (
        <Button small variant="line" busy={busy !== null} onClick={() => void open()}>Open the shared note</Button>
      )}
      <Failure error={error} />
    </section>
  );
}
