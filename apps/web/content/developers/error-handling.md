---
title: Handle errors
group: Cookbook
order: 21
summary: What to retry, what to show and what never to do.
---
Every failure means nothing was granted.

```ts
import { SaesameError, TransportError } from '@saesame/sdk';

try {
  await client.proveAccess({ gateId, secret });
} catch (error) {
  if (error instanceof TransportError) {
    // The request did not go out, or its answer was refused. Offer to reconnect.
    // Never retry with a direct request.
  } else if (error instanceof SaesameError && error.retryable) {
    // For example STALE_ROOT: run the whole flow again, which reads fresh state.
  } else {
    throw error; // REVOKED, NULLIFIER_USED, ISSUER_UNTRUSTED and others are final.
  }
}
```

The one request worth submitting again unchanged is a redemption whose outcome you do not know: call `submitClaim` with the stored claim.
