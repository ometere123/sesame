/**
 * Browser: redeem a one-use action and survive a closed tab.
 *
 * The claim holds the ticket secret, so it is stored before it is submitted. Submitting the same
 * stored claim again returns the same operation; it never creates a second transaction.
 */
import type { Claim, SaesameClient } from '@saesame/sdk';

export interface ClaimStore {
  load(): Claim | null;
  save(claim: Claim): void;
  clear(): void;
}

export async function redeemOnce(client: SaesameClient, input: { gateId: `0x${string}`; actionId: `0x${string}`; secret: Uint8Array; store: ClaimStore }) {
  const { store, ...action } = input;
  let claim = store.load();
  if (!claim) {
    claim = await client.claimTicket({ ...action, onPrepared: (prepared) => store.save(prepared) });
    store.save(claim);
  } else if (!claim.operationId) {
    claim = await client.submitClaim(claim);
    store.save(claim);
  }

  for (let attempt = 0; attempt < 60; attempt++) {
    const view = await client.getRedemptionStatus(claim);
    if (view.status === 'confirmed') {
      // Do not take the service's word for it: read the ticket from the contract.
      return { onChain: await client.isTicketOnChain(claim), txHash: view.txHash };
    }
    if (view.status === 'rejected') {
      store.clear();
      throw new Error(`The redemption was rejected: ${view.reason ?? 'unknown reason'}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  throw new Error('Still not final. Keep the stored claim and check again later.');
}
