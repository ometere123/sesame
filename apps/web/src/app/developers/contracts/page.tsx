import type { Metadata } from 'next';
import { Page } from '@/components/portal/article';
import { ExplorerLink } from '@/components/ui';
import { slugify } from '@/lib/content';
import { DEPLOYMENT } from '@/lib/deployment';
import reference from '../../../../content/reference.json';

export const metadata: Metadata = { title: 'Contract reference' };

const ADDRESS: Record<string, string> = { GateRegistry: DEPLOYMENT.contracts.registry, ActionGate: DEPLOYMENT.contracts.actionGate };

export default function Contracts() {
  return (
    <Page crumbs={['Developers', 'Reference']} title="Contracts" lead="Solidity interfaces on BNB Smart Chain testnet. No owner, no upgrade path, no value held." toc={reference.contracts.map((c) => ({ id: slugify(c.name), title: c.name }))}>
      {reference.contracts.map((contract) => (
        <section key={contract.name} id={slugify(contract.name)}>
          <h2>{contract.name}</h2>
          <p>{contract.summary}</p>
          <p><ExplorerLink kind="address" value={ADDRESS[contract.name]!}>{ADDRESS[contract.name]}</ExplorerLink></p>
          <h3>Functions</h3>
          {contract.functions.map((f) => (
            <div key={f.name} className="member">
              <pre tabIndex={0} className="sig"><code>{f.signature}{f.mutability === 'view' || f.mutability === 'pure' ? ` ${f.mutability}` : ''}</code></pre>
              {f.doc && <p>{f.doc}</p>}
            </div>
          ))}
          <h3>Events</h3>
          {contract.events.map((e) => <pre tabIndex={0} key={e.signature} className="sig"><code>{e.signature}</code></pre>)}
          <h3>Custom errors</h3>
          <p className="codes">{contract.errors.map((e) => <code key={e.signature}>{e.signature}</code>)}</p>
        </section>
      ))}
    </Page>
  );
}
