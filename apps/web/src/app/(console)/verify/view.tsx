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
  { id: 'Read gate root from BNB testnet', title: 'Read the group from BNB testnet', note: 'Your browser reads it itself, so the service cannot swap it' },
  { id: 'Request a one-time challenge', title: 'Ask for a one-time question', note: 'Good for this site only, for three minutes' },
  { id: 'Download the whole group snapshot', title: 'Download the whole member list', note: 'Everybody downloads the same one, so it says nothing about you' },
  { id: 'local-proof', title: 'Make the proof on this device', note: 'Your card is used here and nowhere else' },
  { id: 'Verify the proof', title: 'Send the proof', note: 'It says that a member is here, not which one' }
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
      <PageHead eyebrow="Visit" title="Show you’re a member">
        The group learns that one of its members is here. It does not learn which one.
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
              <h2 className="h3">Step by step</h2>
              <Sequence stages={STAGES} since={since || Number.MAX_SAFE_INTEGER} proving={proving} done={Boolean(live)} failed={Boolean(prove.error)} />
              <Button variant="primary" busy={prove.busy} disabled={!state.gate || !secret || state.gate.paused} onClick={() => void prove.run()}>
                {live ? 'Prove again' : 'Prove membership'}
              </Button>
              {(!state.gate || !secret) && <p className="small muted">{!state.gate ? 'Open a group first.' : 'Make or unlock your card first.'}</p>}
              <Failure error={prove.error} />
              {live && (
                <Notice tone="ok" title="Access granted">
                  For {Math.max(0, Math.ceil(live.expiresAt - now / 1000))} more seconds, in this tab only.
                  <div style={{ marginTop: 8 }}>
                    <Link href="/access" prefetch={false} className="textlink">Open members’ content <span className="arrow">→</span></Link>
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
