'use client';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { RequireTunnel } from '@/components/connection';
import { CredentialPanel } from '@/components/credential';
import { GatePicker, GateSummary, useGate } from '@/components/gate';
import { Sequence, type Stage } from '@/components/sequence';
import { Button, Failure, Notice, PageHead } from '@/components/ui';
import { useNow, useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

const STAGES: Stage[] = [
  { id: 'Read gate root from BNB testnet', title: 'Read the root from BNB testnet', note: 'F1 · your browser reads it, the service cannot substitute it' },
  { id: 'Request a one-time challenge', title: 'Take a one-time challenge', note: 'F2 · bound to this site, valid three minutes' },
  { id: 'Download the whole group snapshot', title: 'Download the whole group', note: 'F3 · checked against the on-chain hash' },
  { id: 'local-proof', title: 'Build the proof on this device', note: 'Your secret is used here and nowhere else' },
  { id: 'Verify the proof', title: 'Submit for verification', note: 'F4 · a proof, a challenge id, no identity' }
];

export function Verify() {
  const { secret, access, setAccess, withClient } = useRuntime();
  const state = useGate();
  const [since, setSince] = useState(0);
  const [proving, setProving] = useState(false);
  const now = useNow();

  const prove = useTask(
    useCallback(async () => {
      if (!state.gate || !secret) return;
      setSince(Date.now());
      setProving(false);
      setAccess(null);
      const granted = await withClient((client) => client.proveAccess({ gateId: state.gate!.gateId, secret, onProving: () => setProving(true) }));
      setAccess(granted);
    }, [state.gate, secret, setAccess, withClient])
  );

  const live = access && access.gateId === state.gate?.gateId && access.expiresAt * 1000 > now ? access : null;

  return (
    <>
      <PageHead eyebrow="Anonymous verification" title="Prove you are in the group">
        The gate learns that an eligible member is here. It does not learn which one.
      </PageHead>
      <RequireTunnel>
        <div className="grid2">
          <div className="stack">
            <GatePicker state={state} />
            {state.gate && <GateSummary gate={state.gate} />}
            {state.gate && <CredentialPanel />}
          </div>
          <div className="stack">
            <div className="panel stack">
              <h2 className="h3">Proof sequence</h2>
              <Sequence stages={STAGES} since={since || Number.MAX_SAFE_INTEGER} proving={proving} done={Boolean(live)} failed={Boolean(prove.error)} />
              <Button variant="primary" busy={prove.busy} disabled={!state.gate || !secret || state.gate.paused} onClick={() => void prove.run()}>
                {live ? 'Prove again' : 'Prove eligibility'}
              </Button>
              {(!state.gate || !secret) && <p className="small muted">{!state.gate ? 'Read a gate first.' : 'Unlock or create a credential first.'}</p>}
              <Failure error={prove.error} />
              {live && (
                <Notice tone="ok" title="Access granted">
                  Valid for {Math.max(0, Math.ceil(live.expiresAt - now / 1000))} more seconds, in this tab only.
                  <div style={{ marginTop: 8 }}>
                    <Link href="/access" prefetch={false} className="textlink">Open protected content <span className="arrow">→</span></Link>
                  </div>
                </Notice>
              )}
            </div>
          </div>
        </div>
      </RequireTunnel>
    </>
  );
}
