---
title: API changelog
group: Changelog
order: 90
summary: Changes to the HTTP API, SDK and contracts.
---
## v1 · SDK 0.5.0 (not released yet)

- A redemption status has a new `stage` field: `waiting`, `sent`, `on-chain`, `final` or `refused`. `client.followClaim` follows a claim to its end.
- `GET /v1/issuer/relayers` and `issuer.getRelayers()`: balances, the shared budget and the state of the relays.
- **Roles.** Issuer routes accept the keys of organisers and helpers as well as the owner's token. New: `GET /v1/issuer/me`, `/organisers`, `/helpers`, `/activity`, `POST /v1/issuer/gates/:gateId/owner`, and the matching SDK calls. New errors `SUSPENDED` and `LIMIT_REACHED`.
- **Waiting.** Only `POST /v1/issuer/publish` lets enrolled commitments in. Before, a revocation let them in as well.
- **Expiry.** `POST /v1/issuer/invites` takes `validDays` and `memberDays` and returns `inviteIds` and `expiresAt`. `GET /v1/issuer/gates/:gateId/members`, `POST /v1/issuer/gates/:gateId/renewals`, and `memberUntil` in the answer to an enrolment.
- **Empty groups.** `POST /v1/issuer/gates` accepts no members and places `placeholderCommitment(gateId)` in the group. `client.checkMembership` returns the size without it.
- `POST /v1/issuer/revocations` returns `operationId: null` when nobody it removed was in the published group.
- **Web sites.** `GET` and `POST /v1/issuer/websites`, `POST /v1/issuer/websites/:id`; `issuer.listWebsites`, `requestWebsite`, `decideWebsite`. An audience the owner allowed for an organiser works for that organiser's gates.
- `GET /v1/health` adds `relayers`. `relayer` was always one address; the SDK's type now says so.

## v1 · SDK 0.4.1

- Documentation in the package only. No code or API change.

## v1 · SDK 0.4.0

- `@saesame/sdk/verify` checks an authorization from the chain alone, and `@saesame/sdk/solidity` ships `SaesameGated` and its interfaces for contracts.
- `nymRpcTransport` puts a viem client on the mixnet. `client.prepare()` fetches the circuit files when a page opens.
- A redemption status has a new `route` field: `mixnet` or `direct`, the path the relayer used to reach the chain. No other API change.

## v1 · SDK 0.3.0 · login protocol 2 (security release)

**SDK 0.2.1 and earlier let a service link a member's logins. Upgrade.**

- `POST /v1/challenges` requires `protocol: 2`; `POST /v1/verify` requires `holderNonce`. Older requests get `CLIENT_UPGRADE_REQUIRED` (426).
- `LoginContext` has a new `holderNonce` field, bound into the login scope and message. Redemption encodings are unchanged.
- New: `ADMISSION_REQUIRED` with a proof-of-work puzzle and `withAdmission`; `POST /v1/issuer/demo-passes`.
- `POST /v1/enrollments` adds `ALREADY_ENROLLED` and `GATE_FULL`, and succeeds when an identical request is repeated.
- `POST /v1/issuer/revocations` changes nothing unless it also queues the update.

## v1 · SDK 0.2.1

- The transport gives the Nym client a new identity on every page load and deletes earlier client stores. No API change.

## v1 · SDK 0.2.0

- First release on npm as `@saesame/sdk`.
- `sealRecord` and `openRecord` encrypt claims and other values under the holder secret.
- The transport reports a `degraded` state after an unanswered request, and `connect()` then sends the probe again.
- `probeUrl` checks a new tunnel before it is reported ready.

## v1 · SDK 0.1.0 (never published to a registry)

- Initial HTTP API, TypeScript SDK and contracts on BNB testnet.
