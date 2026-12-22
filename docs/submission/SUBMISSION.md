# Submission draft

**Not submitted and not published.** The account owner decides when and where.

## Name and tagline

Saesame. Prove access. Conceal the trail.

## One line

Verify eligibility without exposing identity: zero-knowledge membership anchored on BNB testnet, with every protected request over the Nym mixnet.

## Description

Token gates learn a wallet, an address and every visit. Saesame checks only that someone is in the eligible group.

An issuer publishes a group's root on BNB Smart Chain testnet. A member's browser builds a Semaphore proof locally. Chain reads, the challenge, the group download, verification, content and redemption all go through the Nym mixnet, and if the tunnel is not there the request is not sent. A one-use action is enforced by a contract, with a relayer paying gas so the member needs no wallet. Revocation changes the root and takes effect immediately on final state.

It ships as an application, an issuer console, an SDK with an independent consumer app, a developer portal, and an evidence page with the routing measurements and the bypass attempts.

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
- Repository: https://github.com/ometere123/sesame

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
