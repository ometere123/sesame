---
title: One-use redemption
group: Guides
order: 14
summary: Redeem exactly once per credential, confirm it on chain and retry safely.
---
## The flow

<!-- include: examples/redeem-ticket.ts -->

## States

| Status | Meaning | What to do |
| --- | --- | --- |
| `queued` | Accepted, not yet sent | Poll |
| `submitted` | Transaction broadcast | Poll |
| `reconciling` | Being checked against the chain, for example after a lost broadcast | Poll; do not resubmit a new claim |
| `confirmed` | Final on BNB testnet | Keep the claim as your receipt |
| `rejected` | Nothing was redeemed | Read `reason`; a new claim is allowed |

`client.followClaim` does the polling and reports each step: `waiting`, `sent`, `on-chain`, then `final` or `refused`. It says `final` only after this browser has read the ticket from the finalized contract. It keeps nothing, so call it again with the stored claim after a reload:

```ts
await client.followClaim(claim, { onChange: ({ stage, txHash }) => show(stage, txHash), signal });
```

## Retries

The only safe retry is the same stored claim. A new claim has a new ticket but the same nullifier, so while the first is in flight or confirmed it is refused with `NULLIFIER_USED`. That is the point: the contract accepts each nullifier once per action.

If the claim is lost after submission, the ticket secret is gone and so is your ability to show the ticket is yours. The redemption still counts.

Save the claim before submitting it, and do not store it in plain text. `sealRecord` encrypts it under the holder secret:

```ts
import { openRecord, sealRecord, type Claim } from '@saesame/sdk';

const claim = await client.prepareClaim({ gateId, actionId, secret });
localStorage.setItem('receipt', JSON.stringify(await sealRecord(secret, claim)));
await client.submitClaim(claim);

// Later, after the holder unlocks the credential again:
const saved = await openRecord<Claim>(secret, JSON.parse(localStorage.getItem('receipt')!));
```

## What is public

The action, nullifier, ticket commitment, root and time are on chain for anyone. They name no one, but a redemption at a memorable moment, from a small group, narrows who it could be. Hold the ticket secret private.

## Cost

The relayer pays the gas from a capped budget. Holders need no wallet. When the budget is spent, redemptions are refused with `BUDGET_EXHAUSTED`.
