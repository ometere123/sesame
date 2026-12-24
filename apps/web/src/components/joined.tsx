'use client';
import type { MembershipCheck } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import type { JoinedGroup } from '@/lib/storage';
import { lastDay, SMALL_GROUP } from '@/lib/text';
import { Button, Failure, Status } from './ui';

/** While somebody waits, the page looks again by itself: often at first, then once a minute. */
const EARLY_MS = 15_000;
const LATER_MS = 60_000;
const EARLY_CHECKS = 12;

/** One joined group. Whether the card is in is read from the chain, through Nym, never remembered. */
function Group({ group }: { group: JoinedGroup }) {
  const { secret, withClient, tunnelUp, keepJoined } = useRuntime();
  const [found, setFound] = useState<MembershipCheck | null>(null);
  const [checks, setChecks] = useState(0);
  const look = useTask(
    useCallback(async () => {
      if (!secret) return;
      const { commitmentOf } = await import('@saesame/sdk');
      try {
        setFound(await withClient((client) => client.checkMembership({ gateId: group.gateId, commitment: commitmentOf(secret).toString() })));
      } finally {
        setChecks((n) => n + 1);
      }
    }, [secret, withClient, group.gateId])
  );
  const { run, busy } = look;
  const inside = found?.member === true;
  useEffect(() => {
    if (!tunnelUp || inside || busy) return;
    const again = () => {
      if (document.visibilityState === 'visible') void run();
    };
    const timer = setTimeout(again, checks === 0 ? 0 : checks < EARLY_CHECKS ? EARLY_MS : LATER_MS);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [tunnelUp, inside, busy, checks, run]);

  useEffect(() => {
    if (inside && !group.wasIn) void keepJoined(group.gateId, { ...group, wasIn: true });
  }, [inside, group, keepJoined]);

  const over = group.memberUntil !== null && group.memberUntil * 1000 < Date.now();
  return (
    <li className="panel stack" data-group={group.gateId} data-state={inside ? 'member' : found ? 'waiting' : 'unknown'}>
      <div className="row row--between">
        <h3 className="h3">{group.name}</h3>
        {inside ? <Status tone="ok">You’re in</Status> : over ? <Status tone="warn">Membership over</Status> : found && group.wasIn ? <Status tone="bad">No longer in this group</Status> : found ? <Status tone="busy">Waiting for the organiser</Status> : <Status tone="idle">{tunnelUp ? 'Checking' : 'Not checked'}</Status>}
      </div>
      <p className="small muted" aria-live="polite">
        {inside
          ? found.size === 1
            ? 'You are the only member so far, so everybody can tell that a visitor is you.'
            : `One of ${found.size.toLocaleString()} members. The service is not told which of them is visiting.${found.size < SMALL_GROUP ? ' In a small group it can still be guessed, for example from the time.' : ''}`
          : over
            ? 'Ask the organiser for a new invitation. The same card can join again.'
            : found && group.wasIn
              ? 'The organiser has removed this card. A new invitation can bring the same card back.'
            : found
              ? 'The organiser has to let you in. This page looks again by itself, through Nym. You can also close it and come back.'
              : tunnelUp ? 'Reading the member list from the chain…' : 'Connect to see whether you are in.'}
        {group.memberUntil !== null && !over && ` Your membership lasts until ${lastDay(group.memberUntil)}.`}
      </p>
      <Failure error={look.error} />
      <div className="row">
        {inside && <Link href={`/verify#gate=${group.gateId}`} prefetch={false} className="btn btn--small btn--primary">Open the group</Link>}
        {inside && found.gate.policy.actions.length > 0 && <Link href={`/redeem#gate=${group.gateId}`} prefetch={false} className="btn btn--small">Claim a benefit</Link>}
        {inside && found.gate.door && <Link href={`/telegram#gate=${group.gateId}`} prefetch={false} className="btn btn--small">Join the Telegram group</Link>}
        {!inside && tunnelUp && <Button small variant="line" busy={busy} onClick={() => void run()}>Check now</Button>}
        {!inside && <Button small onClick={() => void keepJoined(group.gateId, null)}>Remove from this list</Button>}
      </div>
    </li>
  );
}

/** The groups the unlocked card asked to join, remembered in this browser under that card. */
export function JoinedGroups() {
  const { joined, status, connect } = useRuntime();
  if (joined.length === 0) return null;
  return (
    <section className="stack" aria-label="Your groups">
      <div className="row row--between">
        <h2 className="subhead">Your groups</h2>
        {status === 'idle' && <Button small variant="primary" onClick={() => void connect()}>Connect to Nym</Button>}
      </div>
      <ul className="stack">{joined.map((group) => <Group key={`${group.gateId}-${group.joinedAt}`} group={group} />)}</ul>
    </section>
  );
}
