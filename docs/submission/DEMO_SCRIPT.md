# Three-minute demonstration

An automated recording of the guided demo on the live site (no narration, waits included) is made by the `e2e-live` workflow and kept with its run. The narrated video is not recorded. Use the guided demo at https://saesame.vercel.app/demo: each step is real, and it creates an isolated gate for the session.

Creating a demo gate takes a second or a few of work in the browser before the request is accepted. For judging, open a reviewer link (`scripts/judge-pass.mjs`), which uses reserved capacity; never show the link's `#pass=` part on screen.

Before recording: check `/v1/health`, run the demo once end to end, and keep the Requests drawer visible. A tunnel can come up through a bad gateway; reload and reconnect if the first request times out. Confirmations take a while: cut the wait and say that it was cut.

| Time | Show | Say |
| --- | --- | --- |
| 0:00 | Landing page | A token gate learns who you are, where you are and every time you return. Saesame checks only that you are allowed. |
| 0:20 | Demo steps 1 and 2 | The browser builds a Nym tunnel. Then it makes a secret and a gate is created on BNB testnet with that member among nineteen fictional ones. |
| 0:45 | Steps 3 and 4; open a transaction | The proof is built here and checked by the verifier contract. It says a member of this community is asking, not which. The browser adds randomness of its own, so even the service cannot link two visits. The members' page arrives through the mixnet. |
| 1:15 | Steps 5 and 6 | One ticket on chain with no wallet. The second attempt is refused by the nullifier. |
| 1:45 | Step 7 | Someone who is not a member gets nothing. |
| 1:55 | Steps 8 and 9 | Revoke: a new root on chain. The old grant and a new proof are both refused. |
| 2:20 | Steps 10 and 11 | A direct request is blocked by the browser. Disconnect, and nothing is sent. |
| 2:35 | Evidence page | Direct against Nym, flow by flow, with the source address and the bypass attempts. Say the medians shown there. |
| 2:45 | Developer portal and consumer app | `npm install @saesame/sdk`, used by a separate first-party application with its own server check. No outside team has integrated it yet. |
| 2:55 | Limitations | Testnet, unaudited, small groups are weak cover. |

Do not say: fully anonymous, untraceable, audited, or anything about users or adoption.
