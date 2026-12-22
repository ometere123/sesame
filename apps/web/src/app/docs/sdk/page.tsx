import type { Metadata } from 'next';
import { DEPLOYMENT } from '@/lib/deployment';

export const metadata: Metadata = { title: 'SDK integration' };

const install = `# in the repository
pnpm install
pnpm --filter @saesame/sdk build
pnpm --filter @saesame/sdk pack

# in your application
npm install ./saesame-sdk-0.1.0.tgz
cp node_modules/@saesame/sdk/artifacts/semaphore-10.{wasm,zkey} public/artifacts/`;

const setup = `import { createPrivacyTransport, createSaesameClient } from '@saesame/sdk';

const transport = createPrivacyTransport({
  allowedOrigins: ['${DEPLOYMENT.apiUrl}', '${DEPLOYMENT.rpcUrl}']
});

const bytes = async (name: string) =>
  new Uint8Array(await (await fetch(\`/artifacts/\${name}\`)).arrayBuffer()); // your own static files

export const client = createSaesameClient({
  transport,
  apiUrl: '${DEPLOYMENT.apiUrl}',
  rpcUrl: '${DEPLOYMENT.rpcUrl}',
  contracts: {
    registry: '${DEPLOYMENT.contracts.registry}',
    actionGate: '${DEPLOYMENT.contracts.actionGate}'
  },
  audience: location.origin,            // must be listed in the gate policy
  trustedIssuers: ['${DEPLOYMENT.trustedIssuers[0]}'],
  loadArtifacts: async () => ({
    wasm: await bytes('semaphore-10.wasm'),
    zkey: await bytes('semaphore-10.zkey')
  })
});`;

const use = `await client.connect();                        // throws if no mixnet tunnel; there is no fallback

const access = await client.proveAccess({ gateId, secret });
const page = await client.fetchResource(access, resourceId);   // page.body is text, not HTML

const claim = await client.prepareClaim({ gateId, actionId, secret });
save(claim);                                    // keep it before submitting
const { operationId } = await client.submitClaim(claim);       // safe to repeat
const state = await client.getRedemptionStatus({ ...claim, operationId });`;

const csp = `connect-src 'self' https://validator.nymtech.net https://*.nymtech.net wss:;
script-src 'self' 'wasm-unsafe-eval';
worker-src 'self' blob:;`;

export default function Page() {
  return (
    <>
      <h1>SDK integration</h1>
      <p className="lead">The package holds the same client this console uses. It is not published to a registry yet, so build a tarball from the source.</p>

      <h2>Install</h2>
      <pre className="code">{install}</pre>

      <h2>Configure</h2>
      <pre className="code">{setup}</pre>
      <p>Your origin must be in the gate’s audience list, and the service’s allowlist, before login proofs for it are accepted.</p>

      <h2>Use</h2>
      <pre className="code">{use}</pre>

      <h2>Close the direct path</h2>
      <p>The transport never calls the platform’s fetch for protected requests. Add a Content Security Policy that leaves your API and RPC out of <code>connect-src</code>, so the browser enforces it too:</p>
      <pre className="code">{csp}</pre>

      <h2>Errors</h2>
      <p>Failures throw <code>SaesameError</code> or <code>TransportError</code> with a stable <code>code</code>. Every failure means nothing was granted.</p>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Code</th><th>Meaning</th></tr></thead>
          <tbody>
            {[
              ['TUNNEL_UNAVAILABLE', 'No mixnet tunnel. Nothing was sent.'],
              ['REVOKED', 'The secret’s commitment is not in the current group.'],
              ['STALE_ROOT', 'The group changed; prove again.'],
              ['ISSUER_UNTRUSTED', 'The gate’s issuer is not in trustedIssuers.'],
              ['NULLIFIER_USED', 'This credential already redeemed this action.'],
              ['ARTIFACT_MISMATCH', 'The circuit files do not match the pinned hashes.']
            ].map(([code, meaning]) => (
              <tr key={code}><td><code>{code}</code></td><td>{meaning}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
