# Preflight

What had to be true before building on it, and how each was checked.

| Question | Result | Evidence |
| --- | --- | --- |
| Does a real browser reach the service and BNB RPC through Nym, and fail closed otherwise? | Yes. Refused before connecting and after disconnecting; the server saw a Nym exit address. The development sandbox cannot reach Nym gateways, so these runs happen on GitHub-hosted runners. | `evidence/public/preflight-nym.json` |
| Is there a usable Semaphore verifier on BSC testnet? | No official deployment was assumed. The verifier from `@semaphore-protocol/contracts` 4.14.5 (15,856 bytes) accepted a valid proof and rejected a wrong root under an `eth_call` code override, and was then deployed. | `evidence/public/preflight-bsc-verifier.json`, `deployments/bsc-testnet.json` |
| Do the proving artifacts match the verifier? | Depth 10 artifacts, pinned by SHA-256 in the SDK; real proofs verify in the integration tests and on testnet. | `packages/proofs`, `tests/integration` |
| Proof time | About 0.5 s median in Chromium on a CI runner; 0.9 s in Node on the development machine. | `routing-benchmark.json`, `preflight-bsc-verifier.json` |
| Can the Worker do the verification within its limits? | It runs and nothing has failed, but verification exceeds the Free plan's 10 ms CPU figure. | `worker-cpu.json` |
| Do the SDK's dependencies work outside the monorepo? | Yes, installed from a packed tarball. | `external-sdk.json` |
| Are cron triggers available? | No: all five on the account belong to other projects, which were left untouched. An external scheduler is used. | `docs/DEPLOY.md` |

## Pinned versions

Node 22.24, pnpm 10.28, Next.js 16.5.3, React 19.3.1, `@nymproject/mix-fetch` 3.1.2, Semaphore 4.14.5, viem 2.58.15, Hono 4.13.27, jose 6.3.1, zod 4.6.7, Solidity 0.8.28.
