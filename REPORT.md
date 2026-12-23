# Status report

2026-12-23. What exists, what was verified, and what is not done. Figures come from recorded runs under
`evidence/public/` and from the commands named here; the criterion-by-criterion result is in
[docs/ACCEPTANCE.md](docs/ACCEPTANCE.md).

## Deployed

| Part | Where |
| --- | --- |
| Contracts on BNB testnet (registry, one-use action, verifier, one example contract) | `deployments/bsc-testnet.json`; source verified on Sourcify |
| Gate service on Cloudflare (D1, R2, Queues, external scheduler) and one Nym relay on Vercel | https://saesame-api.delealufejoel.workers.dev |
| Application | https://saesame.vercel.app |
| SDK | [`@saesame/sdk@0.4.1`](https://www.npmjs.com/package/@saesame/sdk) on npm |
| Field Library, an application on the SDK with its own origin and server (ours, not a third party's) | https://saesame-consumer.vercel.app, [repository](https://github.com/ometere123/saesame-field-library) |

## Built and tested, not deployed

| Part | Tested against |
| --- | --- |
| Demo that resumes after a reload or a dead gateway, a shared card to use while waiting, a calm end, sockets limited to port 9001, share card | Real Worker and contracts on a local chain, in a browser; Nym driver replaced |
| Claims of one group side by side, several relayer keys, a second relay, visible claim steps, relayer funds | The same; stand-in relays |
| Owner, organisers and helpers; joining links; private names; empty groups; memberships that end | Every route with every role; browser |
| Gas paid by MegaFuel first, by the relayer otherwise; off until there is a policy | The real relay code, a stand-in for MegaFuel |
| A question that each member answers once, with a recount from the chain | Real proofs and contracts on a local chain; browser |
| Telegram door, switched off | A stand-in for the Bot API that follows its documentation. Not Telegram |
| Joining with a BNB wallet, switched off | Real token and contract-wallet code on a local chain, a stand-in for a browser wallet. No wallet product |
| Approved web sites, starter site, guided setup, SDK 0.5.0 | A separate origin in a browser; a pretend Cloudflare account; the packed package outside the repository |
| Break-in page, landing page, evidence additions | Browser |

## Verified

| Check | Result | Evidence |
| --- | --- | --- |
| Unit, integration and contract tests | 322 (50, 246 and 26) passed, none skipped | `tests.json` |
| The application in Chromium, Firefox and WebKit, phone widths from 320 to 430 pixels | Passed; not Safari and not phones | `pnpm test:web`, `pnpm test:console`, CI job `engines` |
| Journeys on the deployed sites over the real mixnet | All steps passed; no direct responses | `e2e-*.json`, of the deployed release |
| First connection to Nym in a new browser | 110 of 120 connected; median 13.8 s, 95th percentile 21.3 s | `cold-starts.json` |
| Direct versus Nym, 30 trials per flow | No failed request; different source addresses; the exit is a listed Nym node | `routing-benchmark.json` |
| Attempts to get around the mixnet | Blocked, with the documented navigation exception. The recorded run is of the deployed policy, which still allows sockets to any host | `bypass.json` |
| Members of one group claiming together, last claim final | 25 members: 153.5 s before, 11.5 s after. Local chain, stand-in relay | `claims-benchmark.json` |
| Deployed contracts, by reads and simulations | 27 of 27 passed | `bnb-live.json` |
| Recorded transactions read back from chain, with fees | All found | `chain.json` |

## Not done or not met

- **No security audit.** `docs/SECURITY_REVIEW.md` is our own review.
- **Testnet only.** No mainnet deployment.
- **Not submitted.** The narrated video and the introduction post are the owner's to publish.
- **Nothing in "Built and tested, not deployed" has run over the live mixnet**, apart from the connection settings, which the cold-start measurement uses.
- **One integrator, ours.** Nobody else has integrated the SDK.
- **No run from an ordinary connection** is in the evidence, and none on a physical phone or in Safari.
- **Workers Free plan.** Some routes use more than its 10 ms of CPU. None of 300 measured requests failed, but sustained load could be stopped with error 1102.
- **Mixnet reliability.** In 120 first connections, ten did not come up. The page then reloads itself, at most twice, and never connects directly.
- **Demo limits are shared**: 60 public sessions an hour and 200 a day across all visitors, behind a proof of work.
- **Differences from the plan** (Node 22, external scheduler, no Supabase or Render fallback, preflight written afterwards): [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## Spending

0.1007 tBNB of the 0.45 ceiling: deployment gas and 0.10 to fund the relayer, which has sent 431
transactions, spent 0.0069 and holds 0.0931. No mainnet transaction and no paid resource.

On 2026-12-23 a push started the live routing benchmark by itself. It made one demo group and one claim on
the deployed service: three testnet transactions, 0.0000513 tBNB. The benchmark now starts only by hand.
