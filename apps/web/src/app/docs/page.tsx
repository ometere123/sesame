import type { Metadata } from 'next';
import { ExplorerLink } from '@/components/ui';
import { DEPLOYMENT } from '@/lib/deployment';

export const metadata: Metadata = { title: 'How it works' };

export default function Page() {
  return (
    <>
      <h1>How it works</h1>
      <p className="lead">An issuer publishes a group of commitments. A holder proves membership in that group without saying which member they are, over a network path that hides where they are.</p>

      <h2>Roles</h2>
      <ul>
        <li><strong>Issuer.</strong> Decides who is eligible, admits and revokes commitments, and signs each new group root. Holds no funds.</li>
        <li><strong>Holder.</strong> Keeps a random secret in the browser. Its commitment is the only thing the issuer sees.</li>
        <li><strong>Verifier.</strong> The gate service. Checks the proof by calling the verifier contract at the current finalized root, then issues a short capability.</li>
        <li><strong>Relayer.</strong> A capped testnet account that submits roots and redemptions, so holders need no wallet.</li>
      </ul>

      <h2>A login</h2>
      <ul>
        <li>The browser reads the gate’s root, epoch and hashes from the registry contract itself.</li>
        <li>It requests a challenge bound to this application and a short expiry.</li>
        <li>It downloads the whole group snapshot, checks its hash against the chain, and rebuilds the tree.</li>
        <li>It builds a Semaphore proof locally. Scope and message bind chain, registry, gate, epoch, root, challenge and audience.</li>
        <li>The service recomputes both, calls the verifier contract, consumes the challenge atomically, and returns a capability that names no one.</li>
      </ul>

      <h2>A one-use redemption</h2>
      <p>
        The scope for a redemption is stable: it includes the chain, contract, gate and action, and deliberately excludes the epoch, root and challenge. The same credential therefore produces the same nullifier after the group changes, and the contract refuses it a second time. The proof’s message binds the ticket commitment, so a relayer cannot redirect the ticket.
      </p>

      <h2>Revocation</h2>
      <p>Revoking replaces a member’s leaf and advances the epoch. Verification requires the exact current root, with no grace period, so older proofs and capabilities stop working once the change is final.</p>

      <h2>Contracts on BNB testnet</h2>
      <div className="tablewrap">
        <table>
          <tbody>
            <tr><th>GateRegistry</th><td><ExplorerLink kind="address" value={DEPLOYMENT.contracts.registry} /></td></tr>
            <tr><th>ActionGate</th><td><ExplorerLink kind="address" value={DEPLOYMENT.contracts.actionGate} /></td></tr>
            <tr><th>SemaphoreVerifier</th><td><ExplorerLink kind="address" value={DEPLOYMENT.contracts.verifier} /></td></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
