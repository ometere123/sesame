# Status report

2026-12-22. What exists, what was verified, and what is not done.

## Built and deployed

| Part | State |
| --- | --- |
| Contracts on BNB testnet (registry, one-use action, verifier) | Deployed, source verified on Sourcify |
| Gate service on Cloudflare (D1, R2, Queues, scheduled jobs) | Deployed |
| Application: holder flows, issuer console, guided demo, evidence, documentation, developer portal | Deployed on Vercel |
| SDK and a separately hosted consumer | Deployed; SDK installed from a tarball |
| Routing report, comparison, preflight, submission drafts | In `docs/` |

## Verified

| Check | Result | Evidence |
| --- | --- | --- |
| Unit, integration, contract tests | 16, 47, 21 passed; none skipped | `tests.json`, CI |
| Full journeys on the deployed sites through the real mixnet: application, consumer, guided demo | Passed on the current build | `e2e-*.json` |
| Direct versus Nym, 30 trials per flow | No failed requests; source addresses differ | `routing-benchmark.json` |
| Attempts to get around the mixnet | Blocked, with the documented WebSocket and navigation exceptions | `bypass.json` |
| SDK installed outside the repository | Passed | `external-sdk.json` |
| Recorded transactions read back from chain | All found | `chain.json` |
| Acceptance matrix CR-01 to CR-26 | 23 shown, 3 by design (CR-10, CR-25, CR-26) | `/evidence` |

## Not done or not met

- **Not submitted.** The video is not recorded and no introduction post is published.
- **SDK not on npm**: no publishing credential.
- **No outside user.** No third-party integration, pilot or interview. Commercial demand is unvalidated.
- **No security audit.**
- **Workers Free CPU**: some requests exceed 10 ms. The account's plan was not verified. Memory was not measured.
- **Mixnet reliability**: tunnels sometimes come up and carry nothing; this broke two of the automated journeys before the connect-time check was added. The check's failure path is covered by unit tests but has not yet been seen on a real gateway.
- **Browsers**: live journeys run in desktop Chromium only. Phone layouts were checked by screenshot and accessibility scan, not over the mixnet on a phone.
- **Issuer console on the deployed site**: its operations are tested through the SDK against the real Worker and contracts, but no automated journey clicks through the deployed console.
- **Order of work**: the plan asked for a preflight before implementation. `docs/PREFLIGHT.md` records the checks but was written afterwards.
- **Plan differences** (Node 22, external scheduler, no Supabase or Render fallback, issuer signs chain operations rather than each enrolment): see `docs/LIMITATIONS.md`.

## Spending

About 0.031 tBNB of the 0.45 ceiling, 0.03 of it funding the relayer, which still holds 0.029. Deployer balance 0.469 tBNB. No mainnet transaction and no paid resource.

## For the owner

1. Set your own administration token (`docs/DEPLOY.md`). The build's token is deleted.
2. Add an `NPM_TOKEN` secret and run `publish-sdk` if you want the package public.
3. Check the Workers plan before judging.
4. Record the video, post and submit (`docs/submission/`). Recheck the deadline and time zone.
5. Clear the name "Saesame" before spending on a brand.
