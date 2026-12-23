import type { Metadata } from 'next';
import Link from 'next/link';
import { Page } from '@/components/portal/article';
import { ExplorerLink } from '@/components/ui';
import { DEPLOYMENT } from '@/lib/deployment';
import record from '../../../../public/reference/deployment-bsc-testnet.json';

export const metadata: Metadata = { title: 'Deployment' };

export default function Deployment() {
  return (
    <Page crumbs={['Developers', 'Tools']} title="Deployment" lead="What is running, where, and how to check that it is what the source says.">
      <h2>Contracts on chain 97</h2>
      <div className="tablewrap" tabIndex={0}>
        <table>
          <thead><tr><th>Contract</th><th>Address</th><th>Deployment</th></tr></thead>
          <tbody>
            {Object.entries(record).map(([name, c]) => (
              <tr key={name}>
                <td>{name}</td>
                <td><ExplorerLink kind="address" value={c.address} /></td>
                <td><ExplorerLink kind="tx" value={c.txHash} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>The sources are verified on Sourcify with an exact match.</p>
      <h2>Accounts</h2>
      <div className="tablewrap" tabIndex={0}>
        <table>
          <tbody>
            <tr><th>Trusted issuer</th><td><ExplorerLink kind="address" value={DEPLOYMENT.trustedIssuers[0]} /></td></tr>
            {DEPLOYMENT.relayers.map((address, i) => (
              <tr key={address}><th>Relayer {DEPLOYMENT.relayers.length > 1 ? i + 1 : ''}</th><td><ExplorerLink kind="address" value={address} /></td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>Services</h2>
      <div className="tablewrap" tabIndex={0}>
        <table>
          <tbody>
            <tr><th>Gate service</th><td><code>{DEPLOYMENT.apiUrl}</code></td></tr>
            <tr><th>Chain RPC</th><td><code>{DEPLOYMENT.rpcUrl}</code></td></tr>
            <tr><th>Source</th><td><a className="textlink" href={DEPLOYMENT.repository} rel="noreferrer">{DEPLOYMENT.repository} ↗</a></td></tr>
          </tbody>
        </table>
      </div>
      <p>
        This page deliberately does not call the service: a direct request from your browser would be refused by this site’s own security policy. For live status, connect on the <Link href="/routing" prefetch={false}>routing page</Link>, or see how to <Link href="/developers/auditing">audit a gate</Link>.
      </p>
    </Page>
  );
}
