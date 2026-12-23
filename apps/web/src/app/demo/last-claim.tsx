'use client';
/**
 * The demo itself lives in one tab. The claim it handed in does not need the tab: the relayer has
 * it. What is needed to ask how it went is kept here, without the ticket secret and without the
 * credential, so a page opened later can show how it ended.
 */
import type { Claim, ClaimStage } from '@saesame/sdk';
import { useEffect, useState } from 'react';
import { ClaimProgress } from '@/components/claim-progress';
import { ExplorerLink } from '@/components/ui';
import { useRuntime } from '@/lib/runtime';

export interface LastClaim {
  claim: Claim;
  stage: ClaimStage;
  txHash?: string;
}

const LAST = 'saesame.demo.claim';

export function rememberClaim(last: LastClaim): void {
  window.localStorage.setItem(LAST, JSON.stringify(last));
}

export function lastClaim(): LastClaim | null {
  try {
    const value = window.localStorage.getItem(LAST);
    return value ? (JSON.parse(value) as LastClaim) : null;
  } catch {
    return null;
  }
}

/** A claim from an earlier visit, followed to its end as soon as there is a tunnel. */
export function EarlierClaim({ current }: { current: string | undefined }) {
  const { withClient, tunnelUp } = useRuntime();
  const [last, setLast] = useState<LastClaim | null>(null);
  useEffect(() => setLast(lastClaim()), []);
  const open = last !== null && last.claim.operationId !== current;
  const waiting = open && last.stage !== 'final' && last.stage !== 'refused';
  const [gone, setGone] = useState(false);

  useEffect(() => {
    if (!waiting || !tunnelUp || !last) return;
    const stop = new AbortController();
    withClient((client) =>
      client.followClaim(last.claim, {
        signal: stop.signal,
        onChange: (at) => {
          const next = { ...last, stage: at.stage, ...(at.txHash ? { txHash: at.txHash } : {}) };
          rememberClaim(next);
          setLast(next);
        }
      })
    ).catch((error: { code?: string }) => setGone(error.code === 'NOT_FOUND'));
    return () => stop.abort(new DOMException('The page was left.', 'AbortError'));
    // Followed once per claim and tunnel; `last` changes with every step it reports.
  }, [waiting, tunnelUp, withClient, last?.claim.operationId]);

  if (!open || gone) return null;
  return (
    <section>
      <h3>Your earlier ticket</h3>
      <ClaimProgress stage={last.stage} />
      <p className="small muted">
        {last.txHash && <>Transaction <ExplorerLink kind="tx" value={last.txHash} />. </>}
        {waiting && !tunnelUp && 'Connect to see how it went. '}
        The credential that claimed it was gone when its tab closed.
      </p>
    </section>
  );
}
