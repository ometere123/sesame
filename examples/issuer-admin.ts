/**
 * Browser: issuer operations. The administration token is supplied by the operator at run time.
 * Never put it in source, a bundle or a URL.
 */
import { createIssuerClient, createPrivacyTransport } from '@saesame/sdk';

const API = 'https://saesame-api.delealufejoel.workers.dev';

export async function inviteAndPublish(adminToken: string, gateId: `0x${string}`, seats: number) {
  const transport = createPrivacyTransport({ allowedOrigins: [API], probeUrl: `${API}/v1/health` });
  await transport.connect();
  const issuer = createIssuerClient({ transport, apiUrl: API, adminToken });

  // 1. Hand each invitation to one person through a channel you already trust.
  const invites = await issuer.createInvites(gateId, seats);

  return {
    invites,
    // 2. After people enrol, publish: this builds the next group and anchors its root on chain.
    publish: () => issuer.publish(gateId),
    // 3. Revocation advances the epoch. Older proofs and grants stop working.
    revoke: (commitments: string[]) => issuer.revoke(gateId, commitments)
  };
}
