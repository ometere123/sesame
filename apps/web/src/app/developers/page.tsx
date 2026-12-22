import type { Metadata } from 'next';
import Link from 'next/link';
import { Page } from '@/components/portal/article';
import { codeBlock, navigation } from '@/lib/content';

export const metadata: Metadata = { title: 'Developers' };

const START = `const client = createSaesameClient({
  transport, apiUrl, rpcUrl, contracts, audience, trustedIssuers, loadArtifacts
});

await client.connect(); // Nym tunnel, or nothing is sent
const access = await client.proveAccess({ gateId, secret }); // proved on the device
const page = await client.fetchResource(access, 'field-notes');`;

const PATHS = [
  ['/developers/quickstart', 'Add private login to an app', 'Install the SDK, host the circuit files and sign a holder in.'],
  ['/developers/verify-grants', 'Protect your own API', 'Accept a short-lived grant on your server without learning who holds it.'],
  ['/docs/verify-yourself', 'Verify without our service', 'Check a proof on your own server, or inside your own contract.'],
  ['/developers/auditing', 'Audit a gate', 'Check the served group and any redemption against the chain.'],
  ['/developers/issuer-automation', 'Run an issuer', 'Invite, publish and revoke from your own operator tool.']
] as const;

export default function Developers() {
  return (
    <Page crumbs={['Developers']} title="Build with Saesame" lead="A TypeScript SDK, an HTTP API, contracts on BNB testnet and the tools to check them. Reference pages are generated from the code.">
      <div className="row">
        <Link href="/developers/quickstart" className="btn btn--primary">Quickstart</Link>
        <Link href="/developers/api" className="btn btn--line">API reference</Link>
        <Link href="/developers/explorer" className="btn btn--line">Gate explorer</Link>
      </div>
      <div style={{ margin: '28px 0' }} dangerouslySetInnerHTML={{ __html: codeBlock(START, 'ts') }} />
      <section className="index">
        <h2>Choose a path</h2>
        <ul>
          {PATHS.map(([href, title, text]) => (
            <li key={href}>
              <Link href={href}>
                <strong>{title}</strong>
                <span>{text}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className="index">
        <h2>Reference and tools</h2>
        <ul>
          {navigation('developers')
            .filter((g) => g.title === 'Reference' || g.title === 'Tools')
            .flatMap((g) => g.items)
            .map((item) => (
              <li key={item.href}>
                <Link href={item.href}>
                  <strong>{item.title}</strong>
                </Link>
              </li>
            ))}
        </ul>
      </section>
    </Page>
  );
}
