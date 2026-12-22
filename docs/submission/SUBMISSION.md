# Submission draft

**Not submitted and not published.** The account owner decides when and where.

## Name and tagline

Saesame. Prove access. Conceal the trail.

## One line

Verify eligibility without exposing identity: zero-knowledge membership anchored on BNB testnet, with every protected request over the Nym mixnet.

## Lead use case

Privacy-preserving access to member-only community resources and benefits without revealing which eligible member is requesting access: protected reading, a benefit each member can claim once, removal of a member, and an integration path for the community's own site. The demonstration groups are fictional.

## Description

Token gates learn a wallet, an address and every visit. Saesame checks only that someone is in the eligible group.

An issuer publishes a group's root on BNB Smart Chain testnet. A member's browser builds a Semaphore proof locally. Chain reads, the challenge, the group download, verification, content and redemption all go through the Nym mixnet, and if the tunnel is not there the request is not sent. A one-use action is enforced by a contract, with a relayer paying gas so the member needs no wallet. Revocation changes the root and takes effect immediately on final state.

It ships as an application, an issuer console, a published SDK ([`@saesame/sdk`](https://www.npmjs.com/package/@saesame/sdk)) with a separately hosted reference consumer, a developer portal, and an evidence page with the routing measurements and the bypass attempts.

## Why Nym and why BNB Smart Chain

Without Nym, the gate service and the chain node see the member's address at the moment they prove membership. Here all six holder requests leave from a mixnet exit or are not sent, and the page's security policy has no direct route to switch to.

Without BNB Smart Chain, the group and the spent tickets would live in the operator's database, where one member could be shown a different group or a ticket quietly reused. Here every holder checks the same finalized root, a verifier contract checks the proof, and ActionGate refuses a second redemption.

## A judge's path

Open the demo link (a reviewer pass, if given, uses reserved capacity), connect, and run the eleven steps: join a fictional community of twenty, prove membership, read, claim once, be refused a second time, refuse an outsider, remove yourself, and watch the old access stop. Nothing needs a wallet or an account.

## What each part contributes, and what is outside the model

Semaphore proves membership without naming the member. BNB testnet holds the one group root everyone checks and refuses a second claim. Nym keeps the member's address away from the service and the chain node. Outside the threat model: the web host that serves the code, a global network observer, small groups, the issuer's own knowledge of whom it admitted, and a compromised browser.

## Integration

`npm install @saesame/sdk` (0.3.0 or later), copy two circuit files, call `proveAccess`, verify the grant on your server. The reference consumer does exactly this on its own origin.

## Against what gates use today

A wallet gate and a signed credential with a status list are simpler and faster, and both let the service link a member's visits and see their address. Saesame pays for unlinkability with more requests, seconds of mixnet delay and a passphrase. The measured comparison and its assumptions are in `docs/COMPARISON.md`.

## Track criteria

| Criterion | Where to look |
| --- | --- |
| Nym traffic coverage | Routing report: the outbound inventory and F1 to F6 |
| Routing report | `docs/ROUTING_REPORT.md`, `evidence/public/`, `/evidence` |
| End-to-end BNB flow | `/demo`; `evidence/public/e2e-demo.json` |
| BNB integration | Three verified contracts; transactions in `evidence/public/chain.json` |

## Links

- App: https://saesame.vercel.app
- Demo: https://saesame.vercel.app/demo
- Evidence: https://saesame.vercel.app/evidence
- Developers: https://saesame.vercel.app/developers
- Reference consumer: https://saesame-consumer.vercel.app
- SDK: https://www.npmjs.com/package/@saesame/sdk
- Repository: https://github.com/ometere123/sesame
- Security review: https://github.com/ometere123/sesame/blob/main/docs/SECURITY_REVIEW.md
- Known limitations: https://github.com/ometere123/sesame/blob/main/docs/LIMITATIONS.md
- Reproduction steps: https://github.com/ometere123/sesame/blob/main/docs/EVIDENCE.md

## Roadmap

Nothing below is built.

1. Independent security review of the contracts, the service and the transport boundary.
2. An outside integrator, and interviews to test whether unlinkable membership is worth its delay to anyone.
3. Workers Paid, then sharded relayer keys, so chain writes are not serialised through one account.
4. Live journeys on physical phones and in other browsers.
5. Issuer roles and several issuers per deployment; expiry per member.
6. Mainnet only after 1, with a funding model for relayed gas.

## Still needed from the owner

- A recorded video following `DEMO_SCRIPT.md`.
- Posting the introduction below, and adding its link.
- A check of the deadline and time zone on the submission page.
- A name and trademark check for "Saesame".

## Draft introduction post for X

> Most gates ask who you are. Saesame only asks whether you belong.
>
> A proof built in your browser, a group anchored on BNB testnet, and every protected request through the @nym mixnet or not sent at all.
>
> Try the three-minute demo: https://saesame.vercel.app/demo
> Testnet, unaudited.
