# Saesame

**Prove access. Conceal the trail.**

**A member claims what is theirs, once, and the organisation is not told which member it was.** Saesame lets a service check that someone is eligible without learning who. The holder's browser builds a zero-knowledge membership proof, the eligible group is anchored on BNB Smart Chain testnet, and every protected request goes through the Nym mixnet or is not sent.

| | |
| --- | --- |
| Application | https://saesame.vercel.app |
| Guided demo (no wallet; the recorded runs took 2 min 24 s and 2 min 41 s) | https://saesame.vercel.app/demo |
| Developer portal | https://saesame.vercel.app/developers |
| Try to break in: six attempts that must be refused | https://saesame.vercel.app/break-in (from the next release) |
| Evidence | https://saesame.vercel.app/evidence |
| Field Library, an application built on the SDK (own origin and server) | https://saesame-consumer.vercel.app |
| SDK on npm | https://www.npmjs.com/package/@saesame/sdk |
| Gate service | https://saesame-api.delealufejoel.workers.dev/v1/health |

Testnet only. Not independently audited. SDK 0.2.1 and earlier had a login-linkability flaw, fixed in 0.3.0 ([security review](docs/SECURITY_REVIEW.md)). Read [limitations](docs/LIMITATIONS.md) before relying on any of it.

![The first page: a member claims one hour with a lawyer, and the association is not told who](docs/images/landing.png)

The page as built from this branch; the live site gets it with the next release.

## What it is

The example the application opens with: a professional association gives every member one confidential hour with a lawyer. A member claims it. The association learns that a member used one and cannot use another; it is not told who. The association, the member, the demo and the Field Library groups are fictional; no community or company uses Saesame yet.

What is on the `main` branch is deployed. The rest of this list is built and tested on local copies and waits for its release: several organisers with helpers, joining links and private names, memberships that end, the Telegram door, joining with a BNB wallet, questions that members answer once, approved web sites, several relayer keys and a second relay, the break-in page, and SDK 0.5.0. [REPORT.md](REPORT.md) says what each was tested against.

- **App**: holder onboarding, credential backup and recovery, proofs, protected content, one-use redemption.
- **Console** for the owner, organisers and their helpers: create groups, invite by link, publish, remove, pause, edit protected content, approve web sites, watch transactions and gas.
- **Questions**: every member of a group answers once, no count before it closes, and anyone can count again from the chain (`pnpm votes:recount`).
- **Doors**, both switched off on the hosted service until they have been tried with real Telegram and real wallets: a one-time pass from an anonymous proof into a Telegram group, and joining a group with a BNB wallet that holds enough.
- **SDK** (`packages/sdk`): the same client the app uses. [`npm install @saesame/sdk`](https://www.npmjs.com/package/@saesame/sdk).
- **Protocol**: `GateRegistry` and `ActionGate` contracts, the Semaphore verifier, and a gate service that cannot name a holder.
- **Field Library** ([repository](https://github.com/ometere123/saesame-field-library), generated from `examples/external-host`): a members' library on its own origin that installs the SDK from npm. A first-party reference, not third-party adoption.

## BNB testnet deployment (chain 97)

| Contract | Address |
| --- | --- |
| GateRegistry | [`0x74055543c6feb299eec7a2c9e730eddf72d7eba8`](https://testnet.bscscan.com/address/0x74055543c6feb299eec7a2c9e730eddf72d7eba8) |
| ActionGate | [`0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1`](https://testnet.bscscan.com/address/0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1) |
| SemaphoreVerifier | [`0x00e1e9621b390e9c72262f83546c021af9eb525d`](https://testnet.bscscan.com/address/0x00e1e9621b390e9c72262f83546c021af9eb525d) |

Source is verified on Sourcify. Deployment transactions are in [deployments/bsc-testnet.json](deployments/bsc-testnet.json). What the chain decides, what it records and how to check it: [BNB Chain integration](https://saesame.vercel.app/developers/bnb-chain).

## Why these two networks

**Nym**: a proof that hides who you are is of little use if the connection carrying it says where you are. All six holder requests leave from a mixnet exit or are not sent.

**BNB Smart Chain**: without it the group and the spent tickets would live in the operator's database. Holders check the same finalized root, a verifier contract checks the proof, and `ActionGate` refuses a second redemption.

## Run it

Node 22, pnpm 10.

```bash
pnpm install
pnpm build              # contracts, generated reference, SDK and applications
pnpm lint && pnpm typecheck
pnpm test               # unit
pnpm test:integration   # real proofs, real contracts on a local chain, the real Worker in Miniflare
pnpm contracts:test     # Foundry
pnpm test:web           # the application in a browser: first minute, break-in page, phone widths (BROWSER=firefox or webkit)
pnpm test:console       # organisers, helpers, joining, the Telegram door and wallets in a browser
pnpm test:library       # Field Library in a browser; first run npm ci in examples/external-host. Nym driver replaced
pnpm exec tsx scripts/verify-bnb-live.ts  # reads and simulations against the deployed contracts
pnpm test:external-sdk  # the packed SDK installed outside the monorepo
pnpm test:routing       # tries to get around the mixnet on the deployed applications
pnpm evidence:verify    # re-derives the published evidence
pnpm selfhost --dry-run # what a guided setup of your own testnet service would do
```

`pnpm test:routing` and `pnpm evidence:verify` need network access. Tests that need a live Nym tunnel run in GitHub Actions (`.github/workflows/routing.yml`, `e2e-live.yml`, `e2e-library.yml`, `cold-starts.yml`). The first three use the deployed service and cause testnet transactions, so they are started by hand.

## Layout

```
apps/api            Cloudflare Worker (Hono): issuer, verifier, relayer, scheduled jobs
apps/web            Next.js application, issuer console, developer portal, evidence
packages/contracts  Solidity and Foundry tests
packages/sdk        Holder and issuer clients
packages/nym-transport  The only network path for protected flows
packages/proofs     Semaphore adapter
packages/types      Wire schemas and canonical encodings
examples            Type-checked samples and Field Library, deployed separately
tests               Integration, routing and live browser journeys
evidence/public     Machine-readable results with a SHA-256 manifest
```

## Documents

- [Architecture](docs/ARCHITECTURE.md)
- [Threat model](docs/THREAT_MODEL.md)
- [Security review and fixes](docs/SECURITY_REVIEW.md)
- [Integration](docs/INTEGRATION.md)
- [Routing report](docs/ROUTING_REPORT.md)
- [Comparison with a wallet gate and a status list](docs/COMPARISON.md)
- [Evidence](docs/EVIDENCE.md)
- [Deployment](docs/DEPLOY.md)
- [Limitations](docs/LIMITATIONS.md)
- [Approved exceptions to the project rules](docs/EXCEPTIONS.md)
- [What was built](docs/CREATED_EVIDENCE.md)
- [Acceptance reconciliation, criterion by criterion](docs/ACCEPTANCE.md)
- [Status report: what is verified and what is not](REPORT.md)

## License

MIT. Semaphore, the Nym SDK, snarkjs, viem, Hono, Next.js and the other dependencies keep their own licenses.
