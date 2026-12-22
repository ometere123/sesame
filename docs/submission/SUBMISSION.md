# Submission draft

**Not submitted and not published.** The account owner decides when and where.

## Name and tagline

Saesame. Prove access. Conceal the trail.

## One line

Prove you are eligible without telling the service who you are or where you are: zero-knowledge membership anchored on BNB testnet, with every protected request over the Nym mixnet or not sent.

## Lead use case

Privacy-preserving access to member-only community resources and benefits without revealing which eligible member is requesting access: protected reading, a benefit each member can claim once, removal of a member, and an integration path for the community's own site. The demonstration groups are fictional.

## Description

Token gates learn a wallet, an address and every visit. Saesame checks only that someone is in the eligible group.

An issuer publishes a group's root on BNB Smart Chain testnet. A member's browser builds a Semaphore proof locally. Chain reads, the challenge, the group download, verification, content and redemption all go through the Nym mixnet, and if the tunnel is not there the request is not sent. A one-use action is enforced by a contract, with a relayer paying gas so the member needs no wallet; the relayer's own chain calls go through Nym too. An application that would rather not trust our service checks the same proof itself, on its server or inside its own contract. Revocation changes the root and takes effect immediately on final state.

It ships as an application, an issuer console, a published SDK ([`@saesame/sdk`](https://www.npmjs.com/package/@saesame/sdk)), a developer portal, and an evidence page with the routing measurements and the bypass attempts.

**Field Library** shows it as a product: a members' library on its own origin, built only on the published SDK. A visitor gets a library card, reads publications that only the service holds, is admitted by the library's own server, and reserves the one place at an event, enforced by a contract. It is our own reference integration, not third-party adoption.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Member's browser"]
    S[Secret, never leaves] --> P[Semaphore proof, built locally]
    P --> T[One strict transport]
  end
  T -->|Nym mixnet only| API[Gate service: Cloudflare Worker, D1, R2]
  T -->|Nym mixnet only| RPC[BNB testnet RPC]
  T -->|Nym mixnet only| APP[Application's own server]
  API -->|relayer calls, via a relay over Nym| C[(GateRegistry, ActionGate, SemaphoreVerifier)]
  API -->|eth_call at a finalized block| C
  APP -->|reads the gate| C
  RPC --- C
  ISS[Issuer] -->|signs every membership change| API
  HOST[Vercel: code and circuit files, not protected] -.direct.-> Browser
```

## Why Nym and why BNB Smart Chain

Without Nym, the gate service and the chain node see the member's address at the moment they prove membership. Here all six holder requests leave from a mixnet exit or are not sent, and the page's security policy has no direct route to switch to.

Without BNB Smart Chain, the group and the spent tickets would live in the operator's database, where one member could be shown a different group or a ticket quietly reused. Here every holder checks the same finalized root, a verifier contract checks the proof, and ActionGate refuses a second redemption.

## Security work

An adversarial review found that a login scope could let the service link two visits (SDK 0.2.1 and earlier). It was fixed in SDK 0.3.0 with randomness from the holder's browser. The same pass added admission limits with reserved reviewer capacity, per-gate rate limits, atomic enrolment and concurrency-safe membership publication. Details: `docs/SECURITY_REVIEW.md`. This is our own review, not an independent audit.

## A judge's path

Either open Field Library with a reviewer link and follow Join, Shelf, Desk, Events and Card; or open the demo link (a reviewer pass, if given, uses reserved capacity) and press **Run every step for me**: join a fictional community of twenty, prove membership, read, claim once, be refused a second time, refuse an outsider, remove yourself, and watch the old access stop. Nothing needs a wallet or an account.

## What each part contributes, and what is outside the model

Semaphore proves membership without naming the member. BNB testnet holds the one group root everyone checks and refuses a second claim. Nym keeps the member's address away from the service and the chain node. Outside the threat model: the web host that serves the code, a global network observer, small groups, the issuer's own knowledge of whom it admitted, and a compromised browser.

## Integration

`npm install @saesame/sdk` (0.4.0), copy two circuit files, call `proveAccess`, verify the grant on your server. Field Library does exactly this on its own origin. Or skip the service: check `presentMembership` proofs with `@saesame/sdk/verify`, or inherit `SaesameGated` in a contract.

## Against what gates use today

A wallet gate and a signed credential with a status list are simpler and faster, and both let the service link a member's visits and see their address. Saesame pays for unlinkability with more requests, seconds of mixnet delay and a passphrase. The measured comparison and its assumptions are in `docs/COMPARISON.md`.

## Track criteria

| Criterion | Where to look |
| --- | --- |
| Nym traffic coverage | Routing report: the outbound inventory, F1 to F6, the relayer's calls, and each clearnet exception |
| Routing report | `docs/ROUTING_REPORT.md`, `evidence/public/`, `/evidence` |
| End-to-end BNB flow | Field Library and `/demo`; `evidence/public/e2e-consumer.json`, `e2e-demo.json` |
| BNB integration | `/developers/bnb-chain`; four verified contracts, one an example built on `SaesameGated`; transactions in `evidence/public/chain.json`; live contract checks in `bnb-live.json` |

## Links

- App: https://saesame.vercel.app
- Demo: https://saesame.vercel.app/demo
- Evidence: https://saesame.vercel.app/evidence
- Developers: https://saesame.vercel.app/developers
- Field Library: https://saesame-consumer.vercel.app
- Field Library repository: https://github.com/ometere123/saesame-field-library
- BNB Chain integration: https://saesame.vercel.app/developers/bnb-chain
- SDK: https://www.npmjs.com/package/@saesame/sdk
- Repository: https://github.com/ometere123/sesame
- Security review: https://github.com/ometere123/sesame/blob/main/docs/SECURITY_REVIEW.md
- Known limitations: https://github.com/ometere123/sesame/blob/main/docs/LIMITATIONS.md
- Reproduction steps: https://github.com/ometere123/sesame/blob/main/docs/EVIDENCE.md

## Not built

1. An independent security review of the contracts, the service and the transport boundary.
2. Sharded relayer keys, so chain writes are not serialised through one account.
3. Journeys on physical phones and in browsers other than Chromium.
4. Issuer roles, several issuers per deployment, and expiry per member.

## Still needed from the owner

- A narrated video following `DEMO_SCRIPT.md`. An unnarrated recording of Field Library on the live site, about two minutes, is kept with `e2e-library` run 51030432974.
- Posting the introduction below, and adding its link.
- A check of the deadline and time zone on the submission page.

## Draft introduction post for X

> Most gates ask who you are. Saesame only asks whether you belong.
>
> A proof built in your browser, a group anchored on BNB testnet, and every protected request through the @nym mixnet or not sent at all.
>
> Try the three-minute demo: https://saesame.vercel.app/demo
> Testnet, unaudited.
