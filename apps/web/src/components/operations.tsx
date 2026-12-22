'use client';
import type { IssuerOperation } from '@saesame/sdk';
import { Empty, ExplorerLink, Hash, Status } from './ui';

export const bnb = (wei: string) => (Number(BigInt(wei) / 10n ** 12n) / 1e6).toFixed(6);
export const operationTone = (status: string) => (status === 'confirmed' ? 'ok' : status === 'rejected' ? 'bad' : 'busy');
/** A transaction state in plain words. The service says confirmed only once the block is finalized. */
export const operationLabel = (status: string | undefined) =>
  status === undefined ? 'not yet submitted'
    : status === 'confirmed' ? 'confirmed and final'
    : status === 'rejected' ? 'rejected'
    : status === 'queued' ? 'sent to the relayer'
    : 'pending on BNB testnet';
const KIND: Record<string, string> = { create_gate: 'Create gate', register_action: 'Register action', advance_root: 'New group', set_paused: 'Pause or resume', redeem: 'Redemption' };

/** The chain transactions the relayer made, newest first. Redemptions carry no member identity. */
export function Operations({ operations, showGate = false }: { operations: IssuerOperation[]; showGate?: boolean }) {
  if (!operations.length) return <Empty title="Nothing yet">Creating a gate or changing its members produces a transaction, listed here.</Empty>;
  return (
    <div className="tablewrap" tabIndex={0}>
      <table>
        <thead><tr><th>Operation</th>{showGate && <th>Gate</th>}<th>Status</th><th>Transaction</th><th>Gas (tBNB)</th></tr></thead>
        <tbody>
          {operations.map((op) => (
            <tr key={op.id}>
              <td>{KIND[op.kind] ?? op.kind}<div className="small muted">{new Date(op.created_at * 1000).toLocaleString()}</div></td>
              {showGate && <td><Hash value={op.gate_id} head={6} tail={4} /></td>}
              <td><Status tone={operationTone(op.status)}>{operationLabel(op.status)}</Status>{op.reason && <div className="mono small">{op.reason}</div>}</td>
              <td>{op.tx_hash ? <ExplorerLink kind="tx" value={op.tx_hash} /> : <span className="muted">—</span>}</td>
              <td className="mono small">{op.spent_wei ? bnb(op.spent_wei) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
