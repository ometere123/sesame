---
title: Audit a gate
group: Cookbook
order: 20
summary: Verify what the service serves, and what it records, from the chain.
---
You do not have to trust the service about membership or redemptions. Both scripts are in `examples/`.

## Is the served group the anchored one?

<!-- include: examples/audit-gate.ts -->

Or use the [gate explorer](/developers/explorer), which does the same checks in your browser through Nym.

## Was a redemption recorded?

<!-- include: examples/check-ticket.ts -->
