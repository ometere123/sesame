'use client';
import type { IssuerClient } from '@saesame/sdk';
import { useCallback } from 'react';
import { IssuerOnly, useIssuerData } from '@/components/issuer';
import { Button, Empty, PageHead } from '@/components/ui';
import { useRuntime } from '@/lib/runtime';
import { dateAndTime } from '@/lib/text';

const WHAT: Record<string, string> = {
  'website.request': 'Asked for a web site', 'website.approved': 'Allowed a web site', 'website.refused': 'Refused a web site', 'wallet.rule': 'Changed joining with a wallet',
  'gate.create': 'Made the group', 'gate.publish': 'Let people in', 'gate.pause': 'Paused the group', 'gate.resume': 'Opened the group again', 'gate.transfer': 'Handed the group over',
  'invite.create': 'Created invitations', 'member.revoke': 'Removed members', 'member.decline': 'Turned people away', 'member.renew': 'Renewed members', 'member.expire': 'Ended memberships that ran out',
  'resource.update': 'Replaced content', 'demo.passes': 'Created reviewer passes',
  'organiser.create': 'Added an organiser', 'organiser.change': 'Changed an organiser', 'organiser.suspend': 'Suspended an organiser', 'organiser.resume': 'Let an organiser back', 'organiser.key': 'Replaced an organiser’s key',
  'helper.create': 'Added a helper', 'helper.change': 'Changed a helper', 'helper.suspend': 'Suspended a helper', 'helper.resume': 'Let a helper back', 'helper.key': 'Replaced a helper’s key'
};

export function Activity() {
  return (
    <>
      <PageHead eyebrow="For organisers" title="Activity">
        What you, your helpers and the service did with your groups. What members do is not recorded with a name, because nobody knows it.
      </PageHead>
      <IssuerOnly><Log /></IssuerOnly>
    </>
  );
}

function Log() {
  const { account } = useRuntime();
  const read = useCallback(async (issuer: IssuerClient) => ({ entries: await issuer.listActivity(), groups: new Map((await issuer.listGates()).map((g) => [g.gate_id as string, g.title ?? g.name])) }), []);
  const { data, reload, busy, view } = useIssuerData(read);
  const by = (actor: string | null, label: string | null) => (actor === account?.id ? 'You' : actor === 'service' ? 'The service' : actor === 'owner' ? 'The owner of the service' : label ?? 'Before names were kept');
  return (
    <div className="stack">
      {view}
      <div className="row"><Button variant="line" busy={busy} onClick={() => void reload()}>Refresh</Button></div>
      {data?.entries.length === 0 && <Empty title="Nothing yet">Everything done from here on is listed.</Empty>}
      {data && data.entries.length > 0 && (
        <div className="tablewrap" tabIndex={0}>
          <table>
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>Group</th></tr></thead>
            <tbody>
              {data.entries.map((a, i) => (
                <tr key={i}>
                  <td className="small">{dateAndTime(a.at)}</td>
                  <td>{by(a.actor, a.label)}</td>
                  <td>{WHAT[a.action] ?? a.action}</td>
                  <td>{data.groups.get(a.gate_id) ?? <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
