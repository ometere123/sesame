# Demonstration script

One story on the live site. An association gives each member one confidential hour with a lawyer; one
member claims it and nobody is told who. The member proves membership, opens what only members can, claims
once, is refused a second claim, loses access on removal, and sends nothing once the mixnet is gone. Then the evidence for where those requests went.

Automated recordings of the live sites (no narration, waits included) come from two workflows and are
kept with their runs: `e2e-live` (the guided demo) and `e2e-library` with `record` (Field Library).
A narrated video of about two minutes exists and is kept outside the repository. It shows the pages as they were before the current release.

## Before recording

- Check `https://saesame-api.delealufejoel.workers.dev/v1/health`: chain `ok`, relayer route `mixnet`.
- Run the demo once end to end. A tunnel can come up through a bad gateway: the page then reloads itself to try another.
- The recorded runs took 2 min 24 s and 2 min 41 s from the first step to the last, mostly testnet confirmations and tunnel setup. Cut the waits and
  say on screen that you cut them.
- A reviewer pass, if used, takes reserved capacity. Never show it on screen.

| Time | Show | Say |
| --- | --- | --- |
| 0:00 | Landing page, first screen | Claim what is yours without saying who you are. Here is an association, a fictional one. It learns that a member used the benefit, not which member. No name, no wallet, no internet address. |
| 0:15 | `/demo`, press **Run every step for me** | No wallet and no account. First the browser builds a tunnel through the Nym mixnet. Without it, nothing is sent. |
| 0:30 | Steps 1 and 2 | A secret is made here. A group of twenty, this one and nineteen fictional others, is recorded on BNB testnet. |
| 0:45 | Steps 3 and 4 | The proof is built in the browser. It says a member is asking, not which one. Now the members' note opens. |
| 1:05 | Step 5, open the transaction on BscScan | One ticket, enforced by a contract. A relayer pays the gas and sends it through the mixnet too. |
| 1:25 | Steps 6 and 7 | A second claim is refused. A stranger cannot even build a proof. |
| 1:45 | Steps 8 and 9 | The member is removed. A new root goes on chain, and the access that worked a minute ago stops. |
| 2:05 | Steps 10 and 11 | A direct request is refused by the browser. Disconnected, nothing is sent by any other route. |
| 2:20 | Evidence page | The same requests with and without the mixnet: a different source address, and the price in time, flow by flow. Say the medians shown there. |
| 2:40 | `/docs/verify-yourself` | No need to trust our server: your own server or contract can check the proof against the chain. |
| 2:50 | Limits | Testnet, unaudited. Small groups and timing are weak cover, and the site you load still sees you load it. |

Field Library (https://saesame-consumer.vercel.app) shows the same guarantees as a product on its own
origin, built only on the published SDK. It is our own reference; no outside team has integrated it.

The break-in page (`/break-in`) is a good ending if there is time: one button, six attempts, each with the name
of whoever refused it. It makes a demo group of its own unless the guided demo is finished in the same tab.

A group's question is worth thirty seconds if one has closed: show the count, then the same count from
`pnpm votes:recount`. Before the deadline there is nothing to show, and that is the point.

Do not say: first, fully anonymous, untraceable, audited, or anything about users or adoption.
