---
title: Architecture
group: Platform
order: 30
summary: Components, data stores and how a redemption moves through them.
---
```
Holder browser ──(Nym mixnet)──► Gate service (Cloudflare Worker) ──► BNB testnet
  secret, proof                    D1 · R2 · Queues                   GateRegistry
  chain reads ──(Nym mixnet)────────────────────────────────────────►  ActionGate
                                                                      SemaphoreVerifier
Static application ◄── Vercel (not a protected path)
```

## Components

| Part | Technology | Role |
| --- | --- | --- |
| Web application | Next.js App Router on Vercel | Holder, issuer and developer surfaces. All protected work runs in the browser. |
| SDK | TypeScript | The same client the application uses |
| Transport | `@nymproject/mix-fetch` | The only protected network path |
| Gate service | Cloudflare Worker with Hono | Challenges, verification, content, relaying |
| Database | Cloudflare D1 | Challenges, outbox, issuer records |
| Objects | Cloudflare R2 (private) | Snapshots and protected content, streamed through the service |
| Queue | Cloudflare Queues | Wakes the relayer |
| Scheduler | cron-job.org calling authenticated endpoints | Reconcile, sync, cleanup |
| Contracts | Solidity, Foundry | Root registry, one-use redemption, Groth16 verifier |

## A redemption, end to end

1. The browser reads the gate and action from finalized chain state.
2. It downloads the snapshot, checks it, and builds an action-bound proof.
3. The service verifies the proof with the contract and records an operation.
4. The relayer signs, stores, then broadcasts `redeem`.
5. The operation is confirmed when its receipt is finalized; the proof payload is deleted.
6. The browser reads `ticketOf` itself to confirm.

A unique index in the database and the contract's own nullifier record each prevent a second redemption independently.
