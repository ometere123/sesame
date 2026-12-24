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

### Questions

An action with `choices` in the policy is a question (`apps/api/src/votes.ts`). The claim's ticket secret is `keccak256(tag, gate, action, choice, salt)`, so the ticket commitment on chain seals the answer. The contracts are unchanged.

| Rule | How it is kept |
| --- | --- |
| One vote per card, in one group | The redemption scope names gate and action and nothing that changes; a member added later has one vote, nobody gets a second from a new epoch |
| A vote for everyone | Capacity may not be below the number of members a group starts with. Members added later need room too: the organiser sets it |
| Nothing is relayed that cannot be counted | The opening comes with the claim and must give its ticket and a valid option |
| No early count | `GET /v1/gates/:gateId/votes/:actionId` answers `votes: null` until the deadline on chain, to everybody |
| A count anyone can repeat | Afterwards it lists every opening whose claim is final; `recount` compares each with `ticketOf` and the total with the contract's counter |

A claim that the contract refuses leaves its opening unpublished; the member can vote again. One sent to the contract without the service has no opening and is reported as missing.

## The relayer

`apps/api/src/relayer.ts` works off the `operations` table. Up to four keys (`RELAYER_PRIVATE_KEY`, `_2` to `_4`) work side by side and share one gas budget.

| Rule | How it is kept |
| --- | --- |
| A key never uses a nonce twice | Each key has its own lease of 15 seconds, renewed while it works. The statement that stores a transaction applies only if the lease is still held. A unique index backs it up. |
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

### A gas sponsor, if there is one

With `GAS_SPONSOR=megafuel` the relayer first asks NodeReal's [MegaFuel](https://docs.nodereal.io/docs/megafuel-overview) whether it pays (BEP-414, `pm_isSponsorable`) and, if so, signs with a gas price of zero. It is off, and needs a policy the owner creates and funds (`scripts/megafuel.mjs`).

| Rule | How it is kept |
| --- | --- |
| Never outside Nym | The question and the transaction go through the relay's tunnel. On the direct route the sponsor is not used at all |
| Never needed | The full fee is set aside first. A no, an error or silence means that the relayer pays; one that takes a transaction and does not deliver is replaced after 20 seconds and left alone for 10 minutes |
| Never twice | The replacement has the same nonce, so at most one of the two can land. Both hashes are kept until one is final |
| One at a time | Only a transaction that is alone in its lane is offered, because MegaFuel does not document how it treats several nonces |

## Roles

| Role | Key | May |
| --- | --- | --- |
| Owner | The token whose SHA-256 is `ADMIN_AUTH_SECRET` | Everything, including organisers, transfers and service-wide data |
| Organiser | Random, stored as a hash in `staff` | Everything in their own groups, within limits |
| Helper | Random, stored as a hash in `staff` | Invite to the groups assigned to them and see how many wait |

`apps/api/src/access.ts` is the only place that decides. A route that names a group calls `gateFor`; any other calls `only`. The caller's row is read again on every request, so a suspension counts at once. The integration tests walk through every registered route with every role and fail for a route they do not know.

The contracts are unchanged and know one issuer. Roles divide the work of one deployment; they do not divide its trust. See [EXCEPTIONS.md](EXCEPTIONS.md).

## Web sites

An audience is allowed for a gate if it is in `APP_ALLOWED_ORIGINS`, or if the owner approved it for the gate's organiser (`websites`, `apps/api/src/websites.ts`). It is checked when a gate is made, when a challenge is issued and when a wallet joins, so taking an approval back counts from the next request. Grants issued before live out their five minutes. A transfer copies the approvals the gate needs to its new organiser.

This limits which site a proof can be bound to. It is not an origin check: requests through the mixnet carry no `Origin` header.

## The Telegram door

An organiser can connect one Telegram chat to a group. `apps/api/src/doors.ts` holds the rules, `telegram.ts` the calls.

1. The member's browser makes a random pass and proves membership over Nym with a scope of its own: `keccak256(protocol, "DOOR_SCOPE", chainId, registry, gateId, doorId, month)`. The message binds the current epoch and root and the SHA-256 of the pass. Only that hash is sent.
2. The service checks the proof with the verifier contract at the finalized block and stores the hash beside the nullifier, for 30 minutes.
3. The member opens `https://t.me/<bot>?start=<pass>`. The webhook finds the hash, adds the account for that month and wipes the hash, in one transaction. The bot answers with a link that asks to join, and approves only valid accounts.
4. In the next month the member does the same again. The five-minute `sync` job reminds accounts whose month is over, waits seven days and removes them. It does one bounded step per run and stops at the first sign that Telegram or the chain cannot be read.

An organiser connects a chat with a one-time code that an administrator of the chat posts there. The bot first checks that it may invite and remove people. The owner registers the webhook from the console.

## Joining with a wallet

An organiser can set a rule: at least so much tBNB, or so much of one token. `apps/api/src/wallet.ts` holds it, `packages/types/src/wallet.ts` the message.

1. The browser asks for a nonce for its card, over Nym. The service stores its hash with the group, card, web site, rule and end.
2. The wallet signs a Sign-In with Ethereum message (EIP-4361) that names the site, wallet, chain 97, nonce, end, group and card.
3. The browser sends the wallet's address and the signature, over Nym. The service rebuilds the message, checks the signature (by key, else ERC-1271) and the balance at the finalized block, and adds the card to the waiting list in one transaction with the use of the nonce and the keyed hash of the wallet.

From there it is a card like any other. The same wallet and card can come again to renew a membership that ends. Changing the rule makes open messages useless.

## Membership updates

Creating a gate, revoking members and publishing enrolments each read one view of the gate, then write the snapshot file, the epoch row, the member changes and the queued transaction in one D1 transaction that applies only if no other update was queued in between. A unique index allows one pending update per gate, and an epoch marked as anchored cannot be rewritten. A refused caller sees `UPDATE_IN_PROGRESS` and nothing has changed.

A commitment that enrolled is *waiting* until an organiser publishes. Nothing else lets it in: a revocation or the expiry job builds the next group without it. Renewals and enrolments move `gates.member_version`, and an update applies only if that number is still the one it was built from.

The registry accepts no zero root, so a group without members holds one placeholder: a hash of its own address, which nobody knows a secret for. Clients can recompute it, and it is left out of every count.

A membership can have an end, at the end of a UTC day. The hourly cleanup job removes everybody whose time is up in a gate with one root update, for at most three gates per run, chosen at random so that one failing gate cannot hold up the others.

## Admission

Anonymous routes cannot be limited per person. Each contested resource has a small free allowance per minute and a larger one for requests that carry a proof of work; invalid requests are refused before either is counted. A challenge can be tried three times. The public demo and the reserved reviewer passes have separate counts and budget.

## Data kept

| Data | Where | Retention |
| --- | --- | --- |
| Holder secret | The holder's browser only, encrypted with a passphrase | Until the holder removes it |
| Commitments, their positions, the random id of the invitation each used, and end dates | D1, issuer table | Life of the gate |
| Organisers and helpers: label, key hash, limits | D1 | Until the owner removes the deployment |
| Who did what as an organiser | D1, activity log | Life of the deployment |
| Web sites organisers asked for, and the owner's answer | D1 | Life of the deployment |
| Telegram chat of a group | D1 | Until the organiser disconnects it |
| Pass hash and nullifier of a door | D1 | The hash 30 minutes at most, wiped when used; the nullifier until the month is over |
| Telegram account ids let in by a door, with their last month | D1, in tables without times or row order | Until removed or lapsed, see [EXCEPTIONS.md](EXCEPTIONS.md) |
| Numbers of Telegram updates already handled | D1 | One to two days |
| Which wallets brought a card: keyed hashes, one per group | D1, in a table without times or row order | Life of the gate |
| Nonce hash of a message to sign, with the card it is for | D1 | Until used, or deleted within an hour or so after its ten minutes |
| Names of members | The organiser's browser only, encrypted with a passphrase | Until the organiser erases them |
| Challenge: nonce hash, audience, epoch | D1 | Deleted about an hour after expiry |
| Pending redemption proof | D1 outbox | Deleted when the operation is final |
| Answers to a question: option and salt, by nullifier | D1, in a table without times or row order | Life of the gate; public once the question has closed |
| Snapshots, content | R2 | Life of the gate; demo gates purged a week after expiry |
| Request logs | None | Worker observability is off |

No table holds a wallet address.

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
| Telegram down or refusing | Passes stay unused, nobody is removed, updates are sent again |
| Every relay down | Operations wait. Nothing goes around Nym |
| An organiser's key lost or leaked | The owner issues a new one; the old one stops at once |
| The expiry job fails for a group | The next run tries again; the member stays in until then |
| A relayer key without gas | Other keys take its work; the owner's console shows a warning |
| Relayer budget spent | Redemptions and updates are refused with `BUDGET_EXHAUSTED` |
