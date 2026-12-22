---
title: API changelog
group: Changelog
order: 90
summary: Changes to the HTTP API, SDK and contracts.
---
## v1 · SDK 0.2.1

- The transport gives the Nym client a new identity on every page load and deletes earlier client stores. No API change.

## v1 · SDK 0.2.0

- First release on npm as `@saesame/sdk`.
- `sealRecord` and `openRecord` encrypt claims and other values under the holder secret.
- The transport reports a `degraded` state after an unanswered request, and `connect()` then sends the probe again.
- `probeUrl` checks a new tunnel before it is reported ready.

## v1 · SDK 0.1.0 (never published to a registry)

- Initial HTTP API, TypeScript SDK and contracts on BNB testnet.
