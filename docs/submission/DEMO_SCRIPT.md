# Three-minute demonstration

Automated recordings of the live sites (no narration, waits included) come from two workflows and are
kept with their runs: `e2e-library` with `record` (Field Library) and `e2e-live` (the guided demo).
The narrated video is not recorded yet.

## Before recording

- Check `https://saesame-api.delealufejoel.workers.dev/v1/health`.
- Make reviewer links (`scripts/judge-pass.mjs`, or the Overview page of the issuer console) and open
  Field Library with one. It uses reserved capacity. Never show the `#pass=` part on screen.
- Run the journey once end to end. A tunnel can come up through a bad gateway: reload and connect again.
- Mixnet requests and testnet confirmations take seconds to minutes. Cut the waits and say that you cut them.

| Time | Show | Say |
| --- | --- | --- |
| 0:00 | Saesame landing page | A token gate learns who you are, where you are and every time you return. Saesame checks only that you belong. |
| 0:15 | Field Library home, then Connect | A members' library on its own site. It never asks your name. The browser builds a Nym mixnet tunnel first; without it nothing is sent. |
| 0:30 | Join: get a library card | A secret is made in this browser, and a gate is recorded on BNB testnet with this card among fictional ones. |
| 0:50 | Shelf: unlock, open a text | The proof is built here. It says a member is asking, not which one. |
| 1:10 | Desk: check in | The library's own server checks the pass, and reads the membership list from the chain itself. |
| 1:25 | Events: reserve; open the receipt on BscScan | One place per card, enforced by a contract. A relayer pays the gas, so there is no wallet. |
| 1:50 | Try a second place; withdraw the card; reopen a text | A second place is refused. Withdrawal publishes a new membership list, and the old pass stops working. |
| 2:10 | How it works page: direct request, disconnect | A direct request is refused by the browser. Disconnected, nothing is sent. |
| 2:25 | Evidence page | Direct against Nym, flow by flow, and the attempts to get around it. Say the medians shown there. |
| 2:40 | BNB Chain page | The chain holds the one list everyone checks and remembers what was used. Semaphore hides which member; Nym hides where they are. |
| 2:50 | `npm install @saesame/sdk` | Field Library uses only the published package. It is our own reference; no outside team has integrated it yet. |
| 2:55 | Limitations | Testnet, unaudited, small groups are weak cover. |

The guided demo at `/demo` shows the same guarantees as eleven labelled checks, and is the faster path
for a judge who wants every refusal in one place.

Do not say: fully anonymous, untraceable, audited, or anything about users or adoption.
