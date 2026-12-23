# Architecture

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
| Web application | Next.js App Router, React, on Vercel | Holder, issuer and developer surfaces. All protected work runs in the browser. |
| SDK | TypeScript | The client the application and the consumer use |
| Transport | `@nymproject/mix-fetch` 3.1.2 | The only protected network path: HTTPS, allowlisted origins, no redirects, no fallback |
| Proofs | Semaphore 4.14.5, depth 10 | Membership and scoped nullifiers. No custom cryptography. |
| Gate service | Cloudflare Worker with Hono | Challenges, verification, content, relaying, issuer operations |
| Database | Cloudflare D1 | Challenges, outbox, issuer records. Authoritative. |
| Objects | Cloudflare R2, private | Snapshots and protected content, streamed through the service |
| Queue | Cloudflare Queues | Wakes the relayer |
| Mixnet relays | Node on Vercel (`relay/`), one or more | Carry the relayer's chain calls through Nym; accept only the listed relayer keys' calls to these contracts |
| Scheduler | cron-job.org calling authenticated POST endpoints | Reconcile (1 min), sync (5 min), cleanup (hourly) |
| Contracts | Solidity 0.8.28, Foundry | Root registry, one-use redemption, Groth16 verifier; `SaesameGated` and an example ballot for other contracts |

## Trust

| Party | Trusted for | Not trusted for |
| --- | --- | --- |
| Issuer | Who is eligible | Knowing who acted: a proof does not say |
| Gate service | Serving content and enforcing login | The root, policy and snapshot, which the holder checks against the chain |
| RPC node | Returning finalized state | Holder identity: it sees a Nym exit |
| Frontend host | Serving the code you run | Nothing protected is rendered or fetched server side |

## Login

1. The holder reads root, epoch, policy hash and snapshot hash from the registry at a finalized block (F1).
2. It fetches the policy, checks its hash, and asks for a one-time challenge (F2).
3. It downloads the whole group, checks hash and root, and finds its own commitment locally (F3).
4. It chooses 32 random bytes and builds a proof scoped to this challenge and those bytes. Because the service cannot set them, it cannot make two logins produce the same nullifier.
5. The service rebuilds the public values from its own state, the chain and the holder's bytes, calls the verifier with `eth_call`, then consumes the challenge atomically (F4).
6. The holder reads content with a five-minute grant; the service re-reads epoch and pause state first (F5).

## Redemption

1. The holder reads the action from chain and builds a proof scoped to the gate and action, bound to a ticket commitment, epoch, root and deadline.
2. The service verifies it before spending gas, records one operation and queues it (F6).
3. The relayer signs, stores the signed transaction, then broadcasts `ActionGate.redeem` through a relay and the Nym mixnet.
4. The contract recomputes scope and message itself, checks the current root and epoch and that the nullifier is unused.
5. The operation is confirmed when the receipt is final; the stored proof is deleted.
6. The holder reads `ticketOf` itself.

A unique index in D1 and the contract's nullifier record each prevent a second redemption independently. The redemption scope deliberately has no random part: it must be the same every time.

## The relayer

`apps/api/src/relayer.ts` works off the `operations` table. Up to four keys (`RELAYER_PRIVATE_KEY`, `_2` to `_4`) work side by side and share one gas budget.

| Rule | How it is kept |
| --- | --- |
| A key never uses a nonce twice | Each key has its own lease of 45 seconds, renewed while it works. The statement that stores a transaction applies only if the lease is still held. A unique index backs it up. |
| Nothing is sent that was not stored | Signed bytes are written before the broadcast. A retry sends the same bytes; a new transaction is built only when the old one can no longer land. |
| Claims do not wait for each other | Redemptions of one gate go out together. The contract accepts each nullifier once, so their order does not matter. |
| Changes keep their place | A new group, a pause or a new action waits until every earlier operation of its gate is final, and everything later waits for it. A new gate's actions may follow its creation at once, with the same key and the next nonce. |
| The keys cannot overspend together | The budget is checked in the statement that stores the transaction. |

One queue message at a time wakes the relayer; it says nothing about what is waiting. A key without gas, or one whose calls fail while another key's work, gives back what it took and rests for a moment.

`RELAY_URL` may name several relays. A call goes to the one that answered last, then to the next if that one cannot be reached or has no tunnel. If none answers, the operation waits: every address in that list is a Nym relay and there is no other route.

A claim is **sent** once a transaction is stored, **on chain** when a block holds it, and **final** when that block is finalized. The status route reports the step, and it can be asked again at any time with the claim's own token.

`pnpm perf:claims` measures this on a local chain with the delay of the mixnet added (`evidence/public/claims-benchmark.json`):

| Members of one group claiming together | Last claim final, before | After | After, three keys |
| --- | --- | --- | --- |
| 1 | 8.0 s | 3.2 s | |
| 10 | 105.7 s | 6.4 s | |
| 25 | 153.5 s | 11.5 s | 9.0 s |

Creating a group that can be claimed from went from 19.6 s to 3.8 s. Most of the time was waiting: one operation per gate until finality, three relay round trips one after another, and a queue that came back seconds later. The live service adds Nym's own variation and a cold tunnel.

## Membership updates

Creating a gate, revoking members and publishing enrolments each read one view of the gate, then write the snapshot file, the epoch row, the member changes and the queued transaction in one D1 transaction that applies only if no other update was queued in between. A unique index allows one pending update per gate, and an epoch marked as anchored cannot be rewritten. A refused caller sees `UPDATE_IN_PROGRESS` and nothing has changed.

## Admission

Anonymous routes cannot be limited per person. Each contested resource has a small free allowance per minute and a larger one for requests that carry a proof of work; invalid requests are refused before either is counted. A challenge can be tried three times. The public demo and the reserved reviewer passes have separate counts and budget.

## Data kept

| Data | Where | Retention |
| --- | --- | --- |
| Holder secret | The holder's browser only, encrypted with a passphrase | Until the holder removes it |
| Commitments and their positions | D1, issuer table | Life of the gate |
| Challenge: nonce hash, audience, epoch | D1 | Deleted about an hour after expiry |
| Pending redemption proof | D1 outbox | Deleted when the operation is final |
| Snapshots, content | R2 | Life of the gate; demo gates purged a week after expiry |
| Request logs | None | Worker observability is off |

The verification tables hold no member, address or account column.

## Events

| Contract | Event |
| --- | --- |
| GateRegistry | `GateCreated`, `RootAdvanced`, `PolicyChanged`, `GatePaused` |
| ActionGate | `ActionRegistered`, `Redeemed(gateId, actionId, nullifier, ticketCommitment, epoch)` |

The exact signatures are generated into the [contract reference](https://saesame.vercel.app/developers/contracts).

## Failure and recovery

| Failure | Behaviour |
| --- | --- |
| Tunnel cannot be built or drops | Protected calls throw; nothing is retried or sent directly |
| RPC unreadable | Access closes with `CHAIN_UNAVAILABLE` |
| Broadcast lost | The same signed transaction is resent; the nonce cannot produce a second one |
| Root update rejected | The console says the chain still has the old group and offers to publish again |
| Queue message lost | The reconcile job drains the outbox |
| One relay or its tunnel down | The next relay carries the calls |
| Every relay down | Operations wait. Nothing goes around Nym |
| A relayer key without gas | Other keys take its work; the owner's console shows a warning |
| Relayer budget spent | Redemptions and updates are refused with `BUDGET_EXHAUSTED` |
