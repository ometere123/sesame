# Evidence

The same results, organised by judging criterion, are at https://saesame.vercel.app/evidence.

Every file is produced by a script or a CI run; `evidence/public/manifest.json` records its SHA-256.

| File | Produced by | Shows |
| --- | --- | --- |
| `tests.json` | `pnpm test:report` | Unit, integration and contract results |
| `comparison.json` | `pnpm compare` | Wallet gate, status list and Saesame: what links two logins, requests and compute |
| `external-sdk.json` | `pnpm test:external-sdk` | The packed SDK works outside the monorepo |
| `external-sdk-registry.json` | `pnpm test:external-sdk --registry` | The package from npm works outside the monorepo |
| `published-sdk.json` | `node scripts/test-published-sdk.mjs` | The SDK suite, including the server that replays a challenge, against the package from npm |
| `bypass.json` | `pnpm test:routing` | Direct routes attempted on the deployed applications and what the browser did |
| `routing-benchmark.json` | `routing` workflow | Direct versus Nym, 30 trials per flow, source addresses masked |
| `preflight-nym.json` | `routing` workflow | Cold tunnel, refusal before connect and after disconnect, wire capture |
| `nym-failure-observed.json`, `routing-benchmark-aborted.json` | `routing` workflow | Real gateway failures: refused, nothing sent directly |
| `preflight-bsc-verifier.json` | `scripts/preflight-bsc-verifier.ts` | Valid, invalid and stale proofs against the deployed verifier |
| `e2e-live.json`, `e2e-consumer.json`, `e2e-demo.json`, `e2e-mobile.json` | `e2e-live` workflow | Full journeys on the deployed applications through the real mixnet (`e2e-consumer` is Field Library) |
| `e2e-reviewer.json` | `e2e-library` workflow with `reviewer` | A single-use reviewer pass admitting a Field Library card through the mixnet |
| `bnb-live.json` | `scripts/verify-bnb-live.ts` | The deployed contracts, by reads and simulations; no transaction sent |
| `claims-benchmark.json` | `pnpm perf:claims` | 1, 10 and 25 members of one group claiming together, before and after, on a local chain with a stand-in relay. Not a measurement of the deployed service |
| `cold-starts.json` | `cold-starts` workflow | Time to a working tunnel in a new browser each time, failures counted. Reads only |
| `normal-connection.json` | `pnpm evidence:add-report <file> --normal-connection` | A demo report downloaded by a person on an ordinary connection, once one is added. Its transactions are checked on chain; addresses and free text are left out |
| `worker-cpu.json` | `wrangler tail` during a live run | Deployed CPU time per route |
| `chain.json` | `pnpm evidence:collect` | Each recorded transaction read back from BNB testnet with its fee, and what the relayer has spent |

## Reproduce

```bash
pnpm install && pnpm build
pnpm evidence:verify           # hashes, benchmark summary, contract code and transactions re-derived
pnpm test:routing              # against the live sites
```

To rerun the mixnet measurements, fork the repository and run the `routing`, `e2e-live`, `e2e-library` and `cold-starts` workflows. The first three make a demo group and a claim on the deployed service, so each run sends testnet transactions; they start only by hand.

## Rules

A skipped, mocked or blocked check is not reported as a pass. The routing benchmark's direct baseline is a separate test page with web security off; the application itself has no direct mode.
