# Approved exceptions

The project rules in [CLAUDE.md](../CLAUDE.md) stand. The owner approved the exceptions below, each for one feature. Nothing else follows from them.

## 1. Several organisers per deployment

**Rule it departs from.** The service was planned with one issuer and one administration token.

**What was built.** The owner can add organisers, and organisers can add helpers. The roles live in the service. The contracts did not change and still know one issuer.

**Invariants.** Every issuer route checks the role and, where it names a group, whose group it is. Another organiser's group is indistinguishable from one that does not exist. Keys are random, shown once and stored as hashes. A suspension counts from the next request. Every administrative action is recorded with who took it.

**Threats.** A leaked key, an organiser reaching for another's groups, an organiser spending the shared gas budget. See the [threat model](THREAT_MODEL.md).

**Events.** `audit_log(at, actor, action, gate_id, detail)`. `actor` is `owner`, the id of an organiser or helper, or `service` for scheduled work. Visits and claims are not in it.

**Failure and recovery.** Replace a key to recover from a lost or leaked one. Suspend to stop somebody at once. The owner can move a group to another organiser.

**Limitation people are told about.** Whoever runs the service can change every group on it, because one signing key serves them all.

**Tests.** `tests/integration/roles.test.ts`, `tests/integration/membership.test.ts`, `tests/e2e/console.local.ts`.

## 2. Direct calls from the Worker to Telegram

**Rule it departs from.** Traffic goes through Nym, with no other route.

**What was built.** The Worker calls `https://api.telegram.org` over ordinary HTTPS, and Telegram calls the Worker's webhook. Only the [Telegram door](ARCHITECTURE.md#the-telegram-door) uses this. The member's proof still reaches the service through Nym only, and nothing else falls back to this route.

**Invariants.** No proof, nullifier, card or pass is in a call to Telegram. The webhook accepts nothing without a secret derived from the bot token (HMAC-SHA256), compared in constant time on every call. A repeated update does nothing. The token is a Worker secret; because it is part of every address, no address or error text of these calls is logged. Without a token only this feature is off.

**Threats.** A forged update, a repeated update, a flood of commands, a leaked token. Whoever has the token controls the bot and can compute the webhook secret: replace it with BotFather, store the new one and register the webhook again.

**Failure and recovery.** When Telegram does not answer, nothing changes: a pass stays unused, nobody is removed, and Telegram sends an unhandled update again.

**Limitation people are told about.** Telegram does not use Nym. It sees the account and the network address of whoever uses it, as always.

**Tests.** `tests/integration/door.test.ts`, against a stand-in for Telegram. It shows what this service does with what the Bot API documentation says. Whether Telegram accepts the real calls can be shown only on a deployment.

## 3. Storing a Telegram account id for the door

**Rule it departs from.** No stable identity of a member is stored.

**What was built.** For each door the service stores a Telegram account id and the last month it is valid for, and which of those accounts the bot let in. It needs both to renew and to remove.

**Invariants.**

- No table, log line or time ties an account to a card or a nullifier. The two sides are in separate `WITHOUT ROWID` tables without timestamps, so not even the order of arrival is kept. When a pass is used, its hash is wiped from the nullifier's row in the transaction that adds the account.
- One card lets in one account per door and UTC month. An unused pass can be replaced by the same card, a used one cannot.
- Only accounts the bot let in are ever removed, never an administrator, and never before a reminder and seven days. While Telegram or the chain cannot be read, the group is paused or the bot lacks a right, nobody is removed. After a pause the reminder and the seven days start again.
- An account is deleted when its month is over and it is not in the chat, when it is removed, and when the organiser disconnects the chat; at the latest three months after its last month.

**Threats.** The service itself could remember, for a moment, that a proof and an account came one after the other. It has no code that does, but members trust it for that. D1 keeps a point-in-time history that the owner of the Cloudflare account can restore to a minute: comparing states before and after a pass was used would tie that month's nullifier of the door to an account. That nullifier leads to no card, login or claim.

**Events.** `audit_log`: `door.webhook`, `door.connect`, `door.remove`. None names an account, and none is written when a member uses the door.

**Limitation people are told about.** People in the chat see the account. In a small group the time of joining can give a member away. Somebody who stops being a member can stay until the next monthly check.

**Tests.** `tests/integration/door.test.ts`, `tests/e2e/console.local.ts`.

## 4. Wallet use at joining

**Rule it departs from.** No wallet address of a member reaches the service.

**What was built.** An organiser can let in wallets that hold a minimum of tBNB, or of an ERC-20, ERC-721 or ERC-1155 token on BNB testnet. The member's wallet signs one message, once, to put a card on the waiting list. Everything after that uses only the card. Joining by invitation is unchanged and needs no wallet.

**Invariants.**

- A signed message is good once, for ten minutes, and only for the web site, group, card, chain and wallet named in it. The service fixes all of them except the wallet when it makes the message, and rebuilds the text itself.
- The signature is checked for a key or, by ERC-1271, for a contract wallet. That check and the balance are read at one finalized block. If the chain cannot be read, nobody is added.
- A wallet brings one card into a group. The service keeps `HMAC(key, chain, group, wallet)` and `HMAC(key, chain, group, wallet, card)`, in a table without row numbers or times. It stores and logs no address, and tells the organiser none.
- It only adds to the waiting list. An organiser's Publish lets people in.
- The page talks to wallets that the browser injects (EIP-6963, or `window.ethereum`), only after a press on the button, and only with `eth_requestAccounts` and `personal_sign`. There is no wallet relay and no code from a wallet company.

**Threats.** The service sees the wallet and the card together while it handles the request, and members trust it to forget that. Whoever has both the database and `ISSUER_SIGNING_KEY` can test whether a known address brought a card, and which. D1's point-in-time history lets the owner of the Cloudflare account compare the states before and after a wallet joined, which shows the keyed hash and the card that came together, but not the address. A token can move to another wallet and bring a second card. A token contract chosen by the organiser can answer whatever it likes; it can admit people to that organiser's group and nothing else.

**Events.** `audit_log`: `wallet.rule`, with the kind of token or `none`. Nothing is written when somebody joins.

**Failure and recovery.** A lost answer is repeated with the same wallet and card, which succeeds without adding anybody twice. A lost card cannot be replaced with the same wallet; the organiser sends an invitation instead. Changing `ISSUER_SIGNING_KEY` would let every wallet bring a card again.

**Limitation people are told about.** The wallet is visible to the service at joining, and the wallet's own connections do not use Nym. Holdings are checked at joining and at renewal, not in between.

**Tests.** `tests/integration/wallet.test.ts` with real tokens and a contract wallet on a local chain, `tests/e2e/console.local.ts` with an injected test wallet. No wallet product was tried.
