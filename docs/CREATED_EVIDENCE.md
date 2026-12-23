# What was built, and what it is built on

## Written for this project

| Area | Location |
| --- | --- |
| Contracts `GateRegistry` and `ActionGate`, with Foundry tests | `packages/contracts` |
| Strict mixnet transport: allowlist, fail closed, no fallback | `packages/nym-transport` |
| Holder and issuer SDK, credential vault | `packages/sdk` |
| Gate service: verification, relayer outbox with several keys, roles, expiry, Telegram door, wallet joining, approved sites, demo, jobs | `apps/api` |
| Application, console, break-in page, developer portal, evidence pages | `apps/web` |
| Nym relay for the service's own chain calls | `relay` |
| Guided setup and starter site | `scripts/setup.mjs`, `examples/quickstart` |
| Independent consumer and samples | `examples` |
| Routing bypass test, benchmark, evidence collection and verification | `tests`, `scripts` |

## Used, not written here

| Component | Role |
| --- | --- |
| Semaphore 4.14.5 (protocol, circuit, verifier) | Membership proofs and nullifiers |
| Nym `mix-fetch` 3.1.2 | Mixnet transport |
| snarkjs, poseidon | Proving |
| viem, Foundry | Chain access, contract tooling |
| Hono, Next.js, React | Service and web framework |
| Instrument Sans, IBM Plex Mono | Typefaces (SIL Open Font License) |

The proof system and mixnet are not new work and are not presented as such. The contribution is joining them to a chain-anchored access policy, with fail-closed routing and evidence for it.

The commit history of this repository records when each part was added.
