'use client';
import type { GateInfo } from '@saesame/sdk';
import { useCallback, useEffect, useState } from 'react';
import { ConnectionControl, RequireTunnel } from '@/components/connection';
import { GatePicker, GateSummary, useGate } from '@/components/gate';
import { Button, Failure, Notice } from '@/components/ui';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

interface Findings {
  members: number;
  revoked: number;
  /** An empty group holds one leaf that nobody knows a secret for. */
  placeholder: boolean;
  actions: Array<{ id: string; title: string; redeemed: number; capacity: number; deadline: number }>;
}

export function Explorer() {
  const state = useGate();
  const { withClient } = useRuntime();
  const [found, setFound] = useState<Findings | null>(null);
  const gate: GateInfo | null = state.gate;

  const inspect = useTask(
    useCallback(async () => {
      if (!gate) return;
      const { group } = await withClient((client) => client.readGroup(gate));
      const actions: Findings['actions'] = [];
      for (const action of gate.policy.actions) {
        actions.push({ id: action.id, title: action.title, ...(await withClient((client) => client.readAction(gate.gateId, action.id))) });
      }
      const { placeholderCommitment } = await import('@saesame/sdk');
      const placeholder = group.members.includes(placeholderCommitment(gate.gateId));
      const revoked = group.members.filter((m) => m === 0n).length;
      setFound({ members: group.members.length - revoked - (placeholder ? 1 : 0), revoked, placeholder, actions });
    }, [gate, withClient])
  );
  useEffect(() => setFound(null), [gate]);

  return (
    <div className="stack explorer">
      <div className="row"><ConnectionControl /></div>
      <RequireTunnel>
        <GatePicker state={state} />
        {gate && <GateSummary gate={gate} />}
        {gate && (
          <div className="row">
            <Button variant="primary" busy={inspect.busy} onClick={() => void inspect.run()}>Check the group and actions</Button>
          </div>
        )}
        <Failure error={inspect.error} />
        {gate && found && (
          <>
            <Notice tone="ok" title="The served group matches the chain">
              Its bytes hash to the anchored value and rebuild the anchored root.
            </Notice>
            <div className="tablewrap" tabIndex={0}>
              <table>
                <tbody>
                  <tr><th>Current members</th><td>{found.members}{found.placeholder && ', besides one placeholder nobody can use'}</td></tr>
                  <tr><th>Revoked leaves</th><td>{found.revoked}</td></tr>
                  <tr><th>Epoch</th><td>{gate.epoch}</td></tr>
                  <tr><th>Audiences</th><td>{gate.policy.audiences.join(', ')}</td></tr>
                  <tr><th>Protected resources</th><td>{gate.policy.resources.map((r) => r.title).join(', ') || 'None'}</td></tr>
                  {found.actions.map((a) => (
                    <tr key={a.id}><th>{a.title}</th><td>{a.redeemed} of {a.capacity} redeemed, closes {new Date(a.deadline * 1000).toLocaleDateString()}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </RequireTunnel>
    </div>
  );
}
