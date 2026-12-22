---
title: Proof and grant lifecycle
group: Guides
order: 12
summary: What happens between a click and a grant, who checks what and how long each thing lives.
---
## Login

| Step | Flow | What happens | Where |
| --- | --- | --- | --- |
| 1 | F1 | Read root, epoch, policy hash and snapshot hash at finalized state | BNB testnet, by the holder |
| 2 | F2 | Fetch the policy and compare its hash; request a one-time challenge | Service |
| 3 | F3 | Download the whole group, check its hash and root, find yourself in it | Holder |
| 4 | | Build the proof. The secret does not leave the device | Holder |
| 5 | F4 | Recompute the public values from server state and the chain; ask the verifier contract; consume the challenge | Service and BNB testnet |
| 6 | F5 | Present the grant; the service re-reads the chain before answering | Service and BNB testnet |

The holder never takes the root from the service, and the service never takes public values from the holder.

## Lifetimes

| Thing | Lives | Can be used |
| --- | --- | --- |
| Challenge | 3 minutes | Once |
| Proof | As long as its challenge or the epoch | Once |
| Grant | 5 minutes, and only while the epoch is unchanged | Until it expires |
| Redemption ticket | Permanently, on chain | One per credential per action |

A grant is a bearer token: whoever holds it can use it for its five minutes. Keep it in memory, send it only through the transport, and drop it when the tab closes.

## Why two different proofs

A login proof is scoped to one challenge, so two logins cannot be linked by their nullifier. A redemption proof is scoped to the gate and action, so the same credential always yields the same nullifier for that action, in every epoch. The first gives unlinkability; the second makes "once" enforceable. See [proofs and nullifiers](/docs/proofs-and-nullifiers).

## What ends access

Revocation publishes a new root and epoch: older proofs return `STALE_ROOT`, older grants stop working on their next read, and the revoked holder gets `REVOKED` when proving again. Pausing returns `GATE_PAUSED` for everything.
