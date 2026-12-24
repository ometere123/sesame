'use client';
import type { IssuerOperation } from '@saesame/sdk';
import { explain } from '@/lib/errors';
import { Empty, ExplorerLink, Hash, Status } from './ui';

export const bnb = (wei: string) => (Number(BigInt(wei) / 10n ** 12n) / 1e6).toFixed(6);
export const operationTone = (status: string) => (status === 'confirmed' ? 'ok' : status === 'rejected' ? 'bad' : 'busy');
/** A transaction state in plain words. The service says confirmed only once the block is final. */
export const operationLabel = (status: string | undefined) =>
  status === undefined ? 'not sent yet'
    : status === 'confirmed' ? 'final'
    : status === 'rejected' ? 'refused'
    : status === 'queued' ? 'waiting to be sent'
    : 'on its way to BNB testnet';
export const KIND: Record<string, string> = { create_gate: 'New group', register_action: 'New benefit', advance_root: 'Member update', set_paused: 'Pause or reopen', redeem: 'Claim' };

/** The chain transactions the service made, newest first. Claims carry no member identity. */
export function Operations({ operations, groups }: { operations: IssuerOperation[]; groups?: Map<string, string> }) {
  if (!operations.length) return <Empty title="Nothing yet">Creating a group or changing its members is written to BNB testnet and listed here.</Empty>;
  return (
    <div className="tablewrap" tabIndex={0}>
      <table>
        <thead><tr><th>What</th>{groups && <th>Group</th>}<th>State</th><th>Transaction</th><th>Fee (tBNB)</th></tr></thead>
        <tbody>
          {operations.map((op) => (
            <tr key={op.id}>
              <td>{KIND[op.kind] ?? op.kind}<div className="small muted">{new Date(op.created_at * 1000).toLocaleString()}</div></td>
              {groups && <td>{groups.get(op.gate_id) ?? <Hash value={op.gate_id} head={6} tail={4} />}</td>}
              <td><Status tone={operationTone(op.status)}>{operationLabel(op.status)}</Status>{op.reason && <div className="small">{explain({ code: op.reason }).title}</div>}</td>
              <td>{op.tx_hash ? <ExplorerLink kind="tx" value={op.tx_hash} /> : <span className="muted">—</span>}</td>
              <td className="mono small">{op.spent_wei ? bnb(op.spent_wei) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
