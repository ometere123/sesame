import type { Metadata } from 'next';
import { Page } from '@/components/portal/article';

export const metadata: Metadata = { title: 'Threat model' };

const THREATS = [
  ['The verifier tries to learn which member logged in', 'The proof reveals only membership. No wallet, account or stable identifier is sent.', 'Small groups and timing can narrow it down.'],
  ['The verifier serves a different group to one person, to mark them', 'The browser checks the snapshot against the hash and root anchored on chain, and everyone downloads the same bytes.', 'An issuer can still publish a group of one. The member count is visible.'],
  ['A network observer links the holder to the service', 'Protected requests go through the Nym mixnet or are refused.', 'Your provider sees that you use Nym. A global observer is out of scope.'],
  ['Code or a bug makes a direct request', 'A single transport, lint rules against other network calls, and a security policy that omits the service and RPC from connect-src.', 'A malicious extension is outside the page’s control.'],
  ['A proof is replayed', 'Challenges are one-time and bound to the application; redemptions bind a ticket and a stable nullifier.', 'A stolen capability works until it expires, at most a few minutes.'],
  ['A revoked member keeps access', 'Exact current root is required, and capabilities carry the epoch.', 'Revocation takes effect when the chain transaction is final.'],
  ['The relayer alters a redemption', 'The proof binds ticket commitment, action, gate and chain.', 'The relayer can delay or refuse to submit.'],
  ['The verifier censors or lies about verification', 'Redemptions are checked by the contract; you can confirm your ticket from chain state.', 'Login is enforced by the service and is not recorded on chain.'],
  ['The frontend host serves altered code', 'Source is public and the circuit hashes are pinned in the SDK.', 'You trust the host for the page you load. This is the largest remaining assumption.'],
  ['The site’s host and the service compare notes on timing', 'The circuit files are asked for as a page opens, not when a proof is made, and nothing else a member does asks the site for anything that names a gate or action.', 'The host knows who opened the site and when. A member who acts seconds later, at a quiet hour, stands out.'],
  ['The service ties a login to a claim', 'Every login has a new nullifier and no account or cookie exists.', 'Actions in one visit share a mixnet exit and happen close together. Reload between them to separate them.'],
  ['The device is lost or compromised', 'The secret and the redemption receipts are encrypted under your passphrase.', 'While unlocked, code running in the page can read them. A compromised browser defeats all of it.']
] as const;

export default function ThreatModel() {
  return (
    <Page crumbs={['Documentation', 'Security']} title="Threat model" lead="What Saesame defends against, how, and what remains. It has not been independently audited.">
      <div className="tablewrap" tabIndex={0}>
        <table>
          <thead><tr><th>Threat</th><th>Defence</th><th>What remains</th></tr></thead>
          <tbody>
            {THREATS.map(([threat, defence, remains]) => (
              <tr key={threat}><td style={{ fontWeight: 550 }}>{threat}</td><td>{defence}</td><td className="muted">{remains}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </Page>
  );
}
