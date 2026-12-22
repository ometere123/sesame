import type { Metadata } from 'next';
import { Page } from '@/components/portal/article';

export const metadata: Metadata = { title: 'Downloads' };

const FILES = [
  ['/reference/deployment-bsc-testnet.json', 'Deployment record', 'Addresses, transactions, blocks and code hashes.'],
  ['/reference/gate-registry.abi.json', 'GateRegistry ABI', 'For any Ethereum-compatible library.'],
  ['/reference/action-gate.abi.json', 'ActionGate ABI', 'Redemption and ticket reads.'],
  ['/reference/schemas.json', 'JSON Schemas', 'Documents and request bodies.'],
  ['/reference/error-codes.json', 'Error codes', 'Codes, statuses and messages.'],
  ['/artifacts/semaphore-10.wasm', 'Circuit witness generator', 'Semaphore depth 10.'],
  ['/artifacts/semaphore-10.zkey', 'Proving key', 'Semaphore depth 10.'],
  ['/artifacts/semaphore-10.json', 'Verification key', 'Semaphore depth 10.']
] as const;

export default function Downloads() {
  return (
    <Page crumbs={['Developers', 'Reference']} title="Downloads" lead="Machine-readable files for integrators and auditors.">
      <section className="index">
        <ul>
          {FILES.map(([href, title, text]) => (
            <li key={href}>
              <a href={href} download>
                <strong>{title}</strong>
                <span>{text} <code>{href.split('/').pop()}</code></span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </Page>
  );
}
