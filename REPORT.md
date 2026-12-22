# Status report

2026-12-22. What exists, what was verified, and what is not done. Figures come from the recorded runs
under `evidence/public/`; the criterion-by-criterion result is in [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md).

## Built and deployed

| Part | State |
| --- | --- |
| Contracts on BNB testnet (registry, one-use action, verifier) | Deployed, source verified on Sourcify |
| Gate service on Cloudflare (D1, R2, Queues, external scheduler) | Deployed |
| Application: holder flows, issuer console, guided demo, evidence, documentation, developer portal | https://saesame.vercel.app |
| SDK | [`@saesame/sdk@0.3.0`](https://www.npmjs.com/package/@saesame/sdk) on npm (login protocol 2; 0.2.1 and earlier are affected, see below) |
| Field Library, an application on the SDK with its own origin and server (a first-party reference) | https://saesame-consumer.vercel.app |
| Routing report, comparison, preflight, submission drafts | In `docs/` |

## Verified

| Check | Result | Evidence |
| --- | --- | --- |
| Unit, integration, contract tests | 18, 79, 21 passed; none skipped | `tests.json`, CI |
| Published SDK against a server that replays a challenge to link logins | 11 of 11 passed | `published-sdk.json` |
| Contract source on Sourcify | Exact match for all three contracts | `chain.json` |
| Journeys on the deployed sites through the real mixnet: holder application, Field Library, guided demo on desktop and emulated phone | All steps passed; no direct responses | `e2e-*.json` |
| Field Library entered with a single-use reviewer pass, over the mixnet | Passed; the pass appeared in no request the browser logged | `e2e-reviewer.json` |
| Deployed contracts: code, source, wiring, commitments, root change, proof verification and refusals, by reads and simulations | 27 of 27 passed | `bnb-live.json` |
| Field Library in a browser against the real Worker and contracts on a local chain, with the Nym driver replaced (not mixnet evidence): navigation, recovery, refusals, layouts, accessibility | 19 of 19 passed | `pnpm test:library` |
| Direct versus Nym, 30 trials per flow | No failed requests; source addresses differ | `routing-benchmark.json` |
| Attempts to get around the mixnet | Blocked, with the documented WebSocket and navigation exceptions | `bypass.json` |
| Published package installed and built outside the repository | Passed | `external-sdk-registry.json` |
| Eight demo journeys at once against the live service (direct, not Nym) | All steps passed; 300 Worker invocations, none failed | `load.json`, `worker-cpu.json` |
| Recorded transactions read back from chain | All found | `chain.json` |

## Security release

Login in versions before 0.3.0 could be linked by a service that handed one member the same
challenge twice. The browser now adds 32 random bytes of its own to every login, and the service
refuses the old protocol. The same release hardens demo and reviewer capacity, per-gate limits,
invitation enrolment and membership publication. Findings, tests and what is not solved:
[docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md). This was an internal review, not an audit.

## Not done or not met

- **Not submitted.** No narrated video and no introduction post. Unnarrated recordings from the live
  sites are kept with the `e2e-library` (run 51030432974) and `e2e-live` workflow runs.
- **Field Library not yet in its own repository.** It lives in `examples/external-host`, installs only
  the published package, and `scripts/export-consumer.mjs` writes it out as a standalone repository,
  which builds from a clean install. Creating the repository needs the owner.
- **No outside user.** No third-party integration, pilot or interview. Commercial demand is unvalidated.
- **No security audit.**
- **Workers Free plan.** Some routes use more than its 10 ms of CPU. None of 300 measured requests
  failed, but sustained load could be stopped with error 1102. Workers Paid starts at US$5 a month.
- **Mixnet reliability.** Some gateways are slow or carry nothing. A dead one is caught at connect; one
  that degrades later shows as "Connection degraded", and the visitor retries or reloads.
- **Phones.** The guided demo runs in an emulated phone browser; nothing was run on a physical phone,
  or in a browser other than Chromium.
- **Issuer console on the deployed site.** Its operations are tested through the SDK against the real
  Worker and contracts locally, and the deployed console is checked to refuse a wrong token. No
  automated journey signs in to it, because no operator token exists until the owner sets one.
- **Demo limits are shared.** 60 public sessions an hour and 200 a day across all visitors, behind a proof of work; reviewer passes use a separate reserve.
- **Order of work.** The plan asked for a preflight before implementation; `docs/PREFLIGHT.md` records
  the checks but was written afterwards.
- **Plan differences** (Node 22, external scheduler, no Supabase or Render fallback, issuer signs chain
  operations rather than each enrolment): see [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## Spending

0.1006 tBNB of the 0.45 ceiling: deployment gas and 0.10 to fund the relayer, which holds about 0.0951.
Deployer balance 0.399 tBNB. No mainnet transaction and no paid resource.

## For the owner

1. Set your own operator token: open the issuer console, "Set up or replace the operator token", and
   store the digest as the Worker secret `ADMIN_AUTH_SECRET`.
2. Decide on Workers Paid before judging.
3. Create the Field Library repository from the form offered, or say to leave it in this one.
4. Just before judging, make reviewer passes (issuer console Overview, or `OWNER_PUBLIC_SETUP.md`, action 5) and give the links privately.
5. Record the narrated video, post and submit (`docs/submission/`). Recheck the deadline and time zone.
6. Clear the name "Saesame" before spending on a brand.
