'use client';
import type { MembershipCheck } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RequireTunnel } from '@/components/connection';
import { BackupButton, CredentialPanel } from '@/components/credential';
import { JoinedGroups } from '@/components/joined';
import { Button, Failure, Field, Notice, PageHead, Status } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { lastDay, readInvitation, SMALL_GROUP } from '@/lib/text';

type Hex = `0x${string}`;
interface Pending {
  gateId: Hex | null;
  invite: string | null;
  accepted: boolean;
}

/** Kept for this tab, so that a reload for another Nym gateway does not lose the invitation. */
const STORE = 'saesame.join.v1';
const NOTHING: Pending = { gateId: null, invite: null, accepted: false };

/**
 * The invitation arrives after the #, which browsers never send to a server. It is taken out of the
 * address bar at once, so it is not left in a screenshot, a bookmark or the history.
 */
function takeInvitation(): Pending {
  const { gateId, invite } = readInvitation(window.location.hash);
  if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  let kept = NOTHING;
  try {
    kept = JSON.parse(window.sessionStorage.getItem(STORE) ?? 'null') ?? NOTHING;
  } catch {
    // Starts from nothing.
  }
  return invite || gateId ? { gateId: gateId as Hex | null, invite, accepted: false } : kept;
}

export function Join() {
  const { secret, borrowed, hasBackup, tunnelUp, withClient, keepJoined, credential } = useRuntime();
  const [pending, setPending] = useState<Pending>(NOTHING);
  const [typed, setTyped] = useState('');
  const [group, setGroup] = useState<MembershipCheck | null>(null);
  const [done, setDone] = useState<{ name: string; memberUntil: number | null } | null>(null);

  const keep = useCallback((next: Pending) => {
    setPending(next);
    if (next.invite || next.gateId) window.sessionStorage.setItem(STORE, JSON.stringify(next));
    else window.sessionStorage.removeItem(STORE);
  }, []);

  useEffect(() => {
    const take = () => keep(takeInvitation());
    take();
    // A second invitation opened in the same tab changes only the part after the #.
    const again = () => window.location.hash && take();
    window.addEventListener('hashchange', again);
    return () => window.removeEventListener('hashchange', again);
  }, [keep]);

  const { gateId, invite } = pending;
  /** A link can be opened before its new group has reached the chain. */
  const [early, setEarly] = useState(false);
  const look = useTask(
    useCallback(async () => {
      if (!gateId) return;
      const number = secret ? (await import('@saesame/sdk')).commitmentOf(secret).toString() : '0';
      try {
        setGroup(await withClient((client) => client.checkMembership({ gateId, commitment: number })));
        setEarly(false);
      } catch (error) {
        const missing = (error as { code?: string }).code === 'NOT_FOUND';
        setEarly(missing);
        if (!missing) throw error;
      }
    }, [gateId, secret, withClient])
  );
  const { run: runLook } = look;
  useEffect(() => {
    setGroup(null);
    setEarly(false);
  }, [gateId]);
  useEffect(() => {
    if (tunnelUp && gateId) void runLook();
  }, [tunnelUp, gateId, runLook]);

  useEffect(() => {
    if (!early || look.busy || !tunnelUp) return;
    const again = setTimeout(() => void runLook(), 10_000);
    return () => clearTimeout(again);
  }, [early, look.busy, tunnelUp, runLook]);

  const join = useTask(async () => {
    if (!secret || !invite) return;
    const joined = await withClient((client) => client.enroll({ invite, secret }));
    const gate = group?.gate ?? (await withClient((client) => client.readGate(joined.gateId)).catch(() => null));
    const entry = { gateId: joined.gateId, name: gate?.policy.name ?? 'Your new group', joinedAt: Date.now(), memberUntil: joined.memberUntil ?? null };
    await keepJoined(joined.gateId, entry);
    keep(NOTHING);
    setTyped('');
    setDone(entry);
  });

  const safe = hasBackup || pending.accepted;
  const own = secret !== null && !borrowed;
  return (
    <>
      <PageHead eyebrow="Join" title="Join a group">
        No account, no email, no wallet and no name. You need the invitation you were sent.
      </PageHead>
      <div className="stack" style={{ maxWidth: 680 }}>
        {done && (
          <Notice tone="ok" title={`You joined ${done.name}`}>
            {done.memberUntil === null ? 'Your membership has no end date.' : `Your membership lasts until ${lastDay(done.memberUntil)}.`} Below you can see when the organiser has let you in.
          </Notice>
        )}
        <JoinedGroups />

        <h2 className="subhead">{done ? 'Join another group' : 'Your invitation'}</h2>
        {!invite && (
          <form
            className="panel stack"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              const read = readInvitation(typed);
              keep({ gateId: (read.gateId ?? gateId) as Hex | null, invite: read.invite, accepted: false });
            }}
          >
            <Field label="Invitation link or code" hint="It works once. The organiser can tell which card used it, but not what that card does later.">
              <input className="input--mono" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
            </Field>
            {typed.trim() && !readInvitation(typed).invite && <p className="small muted">That is not a complete invitation yet.</p>}
            <div className="row"><Button type="submit" variant="primary" disabled={!readInvitation(typed).invite}>Use this invitation</Button></div>
          </form>
        )}

        {(invite || gateId) && (
          <>
            <RequireTunnel>
              <div className="panel stack" aria-label="The group">
                <div className="row row--between">
                  <h3 className="h3">{group ? group.gate.policy.name : early ? 'Looking for the group…' : gateId ? 'Reading the group…' : 'An invitation without a group address'}</h3>
                  {group?.gate.paused ? <Status tone="bad">Paused</Status> : group && <Status tone="ok">Open</Status>}
                </div>
                {group && <p className="muted">{group.gate.policy.issuerStatement}</p>}
                {group && (
                  <p className="small muted">
                    {group.size === 0 ? 'Nobody is in it yet.' : `${group.size.toLocaleString()} ${group.size === 1 ? 'member' : 'members'} now.`}
                    {group.size < SMALL_GROUP && ' In a small group it is easier to guess who a visitor is, for example from the time of a visit.'}
                  </p>
                )}
                {!gateId && <p className="small muted">You will see which group it is for once you have joined.</p>}
                <Failure error={look.error} />
                {early && <p className="small muted" role="status">It is not on BNB testnet. A new group takes about a minute to appear, so this page looks again by itself. If it stays like this, the link is incomplete.</p>}
                {look.error && <div className="row"><Button small variant="line" onClick={() => void runLook()}>Read it again</Button></div>}
              </div>
            </RequireTunnel>

            {invite && (
              <>
                <div className="row row--between"><h3 className="h3">1 · Your card</h3>{own && <Status tone="ok">Ready</Status>}</div>
                <CredentialPanel allowDemo={false} />
                {borrowed && <Notice tone="warn" title="This is a shared demo card">Anyone can use it. <Button small variant="line" onClick={() => credential.lock()}>Use my own card</Button></Notice>}

                <div className="row row--between"><h3 className="h3">2 · Keep it safe</h3>{own && safe && <Status tone="ok">{hasBackup ? 'Backed up' : 'Accepted'}</Status>}</div>
                <div className="panel stack">
                  <p className="muted">
                    Your card exists only in this browser. If you clear it, lose this device or forget the passphrase, nobody can bring the card back, not even the organiser. The backup is an encrypted file that opens with your passphrase.
                  </p>
                  <div className="row">
                    <BackupButton variant={hasBackup ? 'line' : 'primary'} />
                  </div>
                  {!hasBackup && (
                    <label className="check">
                      <input type="checkbox" checked={pending.accepted} disabled={!own} onChange={(e) => keep({ ...pending, accepted: e.target.checked })} />
                      <span>I accept I may lose access</span>
                    </label>
                  )}
                </div>

                <h3 className="h3">3 · Join</h3>
                <div className="panel stack">
                  {group?.member && <Notice tone="info">This card is already in the group. Joining again only moves the date your membership ends, if it has one.</Notice>}
                  <Failure error={join.error} />
                  <div className="row">
                    <Button variant="primary" busy={join.busy} disabled={!tunnelUp || !own || !safe} onClick={() => void join.run()}>Join</Button>
                    <span className="small muted">{!tunnelUp ? 'Connect to Nym first.' : !own ? 'Make or unlock your card first.' : !safe ? 'Download the backup, or accept that you may lose access.' : 'Only the public number of your card is sent.'}</span>
                  </div>
                </div>
              </>
            )}
            <div className="row"><Button small onClick={() => keep(NOTHING)}>Use a different invitation</Button></div>
          </>
        )}
        <p className="small muted">Just looking? <Link className="textlink" prefetch={false} href="/demo">Try the guided demo →</Link></p>
      </div>
    </>
  );
}
