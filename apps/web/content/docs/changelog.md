---
title: Changelog
group: Help
order: 43
summary: What changed in each release.
---
## 0.4.1 — testnet

- Documentation in the npm package only: it names the second package a contract integrator installs. No code change.

## 0.4.0 — testnet

- The circuit files are fetched when a page opens (`client.prepare()`), not while proving. Before, the request to the site's host marked the moment a member was about to prove.
- Verify without the service: `@saesame/sdk/verify` for servers, and `SaesameGated` for contracts, with a deployed example.
- `nymRpcTransport` puts any viem client on the mixnet.
- The relayer's chain calls now go through Nym, and a redemption status says which route was used.
- A member can keep their library card on their device, and demo sessions last seven days.

## 0.3.0 — testnet, security release

- Login proofs include randomness chosen by your browser. Before, a service that repeated a challenge could link two logins of one member. Older clients are refused.
- Contested routes ask for proof of work when busy, so a flood cannot take every place for free. The public demo and reviewer passes have separate capacity.
- An invitation is used up only if the member is actually added.
- Two membership changes at once can no longer leave the database, the group file and the chain disagreeing: one is refused and changes nothing.

## 0.2.1 — testnet

- Every page load uses a new Nym identity and gateway. A reload now really can reach a different gateway, and visits are not linked at the entry gateway.

## 0.2.0 — testnet

- The SDK is published to npm as `@saesame/sdk`.
- Redemption receipts are stored encrypted under the credential that made them.
- The connection shows when it is verified, degraded or unavailable, and reconnects after a reload.
- Demo sessions no longer wait in one queue: the relayer handles different gates at the same time.

## 0.1.0 — testnet

First public testnet release.

- `GateRegistry`, `ActionGate` and `SemaphoreVerifier` deployed to BNB testnet.
- Gate service with login, protected content, relayed one-use redemption and issuer operations.
- TypeScript SDK with strict Nym transport and encrypted credential backups.
- Holder, issuer, routing evidence and documentation surfaces.
