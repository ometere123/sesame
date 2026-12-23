'use client';
import type { DoorPass } from '@saesame/sdk';
import { useCallback, useEffect, useState } from 'react';
import { RequireTunnel } from '@/components/connection';
import { CredentialPanel } from '@/components/credential';
import { GatePicker, useGate } from '@/components/gate';
import { Sequence, type Stage } from '@/components/sequence';
import { Button, Empty, Failure, Notice, PageHead } from '@/components/ui';
import { useNow, useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { monthName } from '@/lib/text';

const STAGES: Stage[] = [
  { id: 'Read gate root from BNB testnet', title: 'Read the group from the chain', note: 'Not from the service' },
  { id: 'Download the whole group snapshot', title: 'Download the whole member list', note: 'Everybody downloads the same one' },
  { id: 'local-proof', title: 'Make a pass and a proof for it', note: 'Both here. The pass itself is not sent' },
  { id: 'Verify the proof', title: 'Have the proof checked', note: 'The service learns that a member asked, not which one' }
];

export function Telegram() {
  const { secret, withClient } = useRuntime();
  const state = useGate();
  const [pass, setPass] = useState<DoorPass | null>(null);
  const [since, setSince] = useState(0);
  const [proving, setProving] = useState(false);
  const now = useNow();
  const { gate } = state;
  const door = gate?.door ?? null;
  useEffect(() => setPass(null), [gate]);

  const make = useTask(
    useCallback(async () => {
      if (!gate || !secret) return;
      setPass(null);
      setProving(false);
      setSince(Date.now());
      setPass(await withClient((client) => client.openDoor({ gateId: gate.gateId, secret, onProving: () => setProving(true) })));
    }, [gate, secret, withClient])
  );
  const minutes = pass ? Math.ceil((pass.expiresAt - now / 1000) / 60) : 0;

  return (
    <>
      <PageHead eyebrow="Telegram" title="Join the Telegram group">
        Show that you are a member and get a pass that lets one Telegram account in for this month.
      </PageHead>
      <RequireTunnel>
        <div className="grid2">
          <div className="stack">
            <GatePicker state={state} />
            {gate && !door && <Empty title="No Telegram group">{gate.policy.name} has not connected one.</Empty>}
            {gate && door && (
              <>
                <CredentialPanel />
                <div className="panel stack">
                  <h2 className="h3">{gate.policy.name} on Telegram, {monthName(door.month)}</h2>
                  <Notice tone="warn" title="Before you go on">
                    <ul className="list">
                      <li>People in that group see your Telegram account: its name, picture and anything else you show there.</li>
                      <li>Telegram does not go through Nym. It sees your account and your network address, as always.</li>
                      <li>The service keeps no note of which card let in which account. In a small group people can still guess it from the time you join.</li>
                      <li>If you stop being a member, your account can stay in the Telegram group until the next monthly check.</li>
                    </ul>
                  </Notice>
                  {pass && minutes > 0 ? (
                    <>
                      <p><strong>Your pass is ready.</strong> Open it in Telegram and press Start. The bot answers with a link to the group.</p>
                      <div className="row">
                        <a className="btn btn--primary" href={pass.url} target="_blank" rel="noreferrer noopener">Open Telegram</a>
                        <Button busy={make.busy} onClick={() => void make.run()}>Make a new pass</Button>
                      </div>
                      <p className="small muted">It works once and for {minutes} more minute{minutes === 1 ? '' : 's'}. Whoever opens it first uses it up, so do not pass it on. It is not stored: if you close this page, make a new one.</p>
                    </>
                  ) : (
                    <>
                      <p className="small muted">One card lets in one account a month. Until the pass is used you can replace it. Next month, do the same again to stay.</p>
                      <div className="row">
                        <Button variant="primary" busy={make.busy} disabled={!secret || gate.paused} onClick={() => void make.run()}>{pass ? 'Make a new pass' : 'Get my pass'}</Button>
                        {!secret && <span className="small muted">Make or unlock your card first.</span>}
                      </div>
                    </>
                  )}
                  <Failure error={make.error} />
                  {make.error?.code === 'DOOR_USED' && <p className="small"><a className="textlink" href={`https://t.me/${door.bot}`} target="_blank" rel="noreferrer noopener">Open the bot</a> with the account you used to get the link to the group again.</p>}
                </div>
              </>
            )}
          </div>
          <div className="panel stack">
            <h2 className="h3">Step by step</h2>
            <Sequence stages={STAGES} since={since || Number.MAX_SAFE_INTEGER} proving={proving} done={Boolean(pass)} failed={Boolean(make.error)} />
          </div>
        </div>
      </RequireTunnel>
    </>
  );
}
