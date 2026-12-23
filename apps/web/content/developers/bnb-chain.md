---
title: BNB Chain integration
group: Get started
order: 5
summary: What BNB Smart Chain testnet decides, what it records, and how to check it yourself.
---
## Why there is a chain at all

A membership service that keeps its own list can show one person a different list, quietly let a removed member stay, or give somebody a second ticket. Saesame puts the parts where that would matter into two contracts on BNB Smart Chain testnet (chain 97), where the service cannot change them without it showing.

| Layer | Its job | What it cannot do |
| --- | --- | --- |
| BNB Smart Chain | Holds the current membership root, epoch and policy hash; records each one-use ticket | Hide who is connecting to anything |
| Semaphore | Proves "I am one of this group" without saying which member | Say whether the group is current, or remember what was used |
| Nym | Carries the holder's requests so they do not arrive from the holder's address | Decide who is a member |
| The Saesame service | Serves content, relays transactions | Forge a proof, change a root without the issuer's signature, or redeem twice |

The issuer still decides who belongs, and a service can still refuse to serve you. The chain makes changes public and ordered; it does not make anyone honest about whom they admit.

## The contracts

| Contract | Address | What it does |
| --- | --- | --- |
| `GateRegistry` | [`0x74055543c6feb299eec7a2c9e730eddf72d7eba8`](https://testnet.bscscan.com/address/0x74055543c6feb299eec7a2c9e730eddf72d7eba8) | One record per gate: issuer, epoch, root, snapshot hash, policy hash, paused. Every change needs the issuer's EIP-712 signature |
| `ActionGate` | [`0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1`](https://testnet.bscscan.com/address/0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1) | Verifies a membership proof and records one ticket per member per action |
| `SemaphoreVerifier` | [`0x00e1e9621b390e9c72262f83546c021af9eb525d`](https://testnet.bscscan.com/address/0x00e1e9621b390e9c72262f83546c021af9eb525d) | The Semaphore 4 Groth16 verifier, used by `ActionGate` and by the service's read checks |

Neither contract has an owner or an upgrade path, and neither holds value. Source is verified on Sourcify. Function signatures and events are in the [contract reference](/developers/contracts); the ABIs and the deployment record are in [downloads](/developers/downloads).

## What goes on chain

| Recorded | Not recorded |
| --- | --- |
| A membership root (one number for the whole group) | Member names, wallets or a member list |
| Hashes of the group snapshot and the policy | Which member proved anything |
| For a redemption: a nullifier and a ticket commitment | The ticket secret, or anything read |

A **nullifier** is a code derived from a member's secret and one action. The same member making the same reservation gets the same code, so it works once. The code is different for every action and says nothing about which member it came from. Its derivation leaves out the epoch and the root, so changing the member list does not reset it.

A small group is still a small group: with twenty members, a ticket means one of twenty.

## Reading and redeeming are different

**Reading** protected content writes nothing on chain. The service reads the gate at a finalized block and asks the deployed verifier, with `eth_call`, whether the proof holds for exactly that root. It checks the gate again on every read, so a grant stops working when the member list moves to a new epoch.

**Redeeming** is a transaction. The browser builds the proof and picks a ticket secret; a relayer sends `ActionGate.redeem` and pays the gas, so a holder needs no wallet. The relayer can send or fail to send. It cannot alter what was proved.

## Transaction states

| What you see | Service status | Meaning |
| --- | --- | --- |
| Waiting to be sent | `queued` | The relayer has the proof; no transaction yet |
| Sent | `submitted`, `reconciling` | A transaction is on its way to a block, or is being sent again |
| On chain | `submitted`, with the stage `on-chain` | A block holds it. That block could still be replaced |
| Final | `confirmed` | Included in a finalized block, with the `Redeemed` event. The service never reports confirmation earlier than this |
| Rejected | `rejected` | The chain refused it, for example because that member had already redeemed. The reason is given |

On BNB testnet a block is final a moment after it is made, so **On chain** is often brief. After `confirmed`, the client reads `ticketOf` from finalized state itself (`isTicketOnChain`) instead of taking the service's word.

A request can be lost on the way. The claim, with its ticket secret, is stored before it is sent, so sending the same claim again is safe and cannot create a second ticket.

## Revocation

Removing a member publishes a new root signed by the issuer, and the epoch goes up by one. A proof for the old epoch is refused by the contract (`StaleEpoch`), grants issued under it stop being accepted, and the removed member cannot build a proof for the new root. Tickets already redeemed stay redeemed. Earlier roots remain readable with `rootAt`.

## Check it yourself

A client checks the chain before it proves anything: the issuer is one it trusts, the policy matches the hash on chain, and the published member list yields the root on chain.

From a clone of the repository:

```bash
pnpm contracts:test                      # Foundry unit and invariant tests
pnpm exec tsx scripts/verify-bnb-live.ts # reads and simulations against the deployed contracts
```

The second command sends no transaction. It compares deployed code with the deployment record, checks source verification, compares the published policy and member list with the hashes on chain, confirms a recorded withdrawal moved the root, runs a fresh proof through the deployed verifier, and simulates the refusals: a second redemption, an old epoch, a missing proof, a root change without the issuer’s signature. Its latest output is on the [evidence page](/evidence), with deployment receipts and every recorded transaction.

To accept a grant on your own server, including the finalized-chain checks, see [verify grants](/developers/verify-grants).

## Limits

This is a testnet release and has not been audited. Testnet coins have no value, the public RPC endpoint can be slow or unavailable, and when the chain cannot be read, access is refused rather than assumed.
