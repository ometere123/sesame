---
title: Operations
group: Platform
order: 31
summary: Health, scheduled jobs, the relayer budget and failure behaviour.
---
## Health

`GET /v1/health` reports whether the service's configured contracts match their expected bytecode on chain 97, the relayer addresses, the key that signs access grants, and the last run of each job. The [deployment page](/developers/deployment) lists the addresses it should match.

## Scheduled jobs

| Job | Cadence | Does |
| --- | --- | --- |
| reconcile | every minute or two | Advances the transaction outbox |
| sync | every 5 minutes | Compares stored snapshots with anchored hashes |
| cleanup | hourly | Deletes expired challenges, counters, invitations and unsent payloads older than a day |

Each is called with its own bearer token, holds a lease and does nothing if called again too soon.

## Relayer budget

The relayer has one to four separate testnet accounts that share a hard cumulative gas budget. When the budget is reached, operations are rejected with `BUDGET_EXHAUSTED`. When one account has too little gas the others take its work; when all do, operations wait.

The owner's console shows each balance, what is left of the budget, roughly how many claims that pays for, and whether each Nym relay answers. It warns when an account or the budget runs low. The same numbers are at `GET /v1/issuer/relayers`.

## Failure behaviour

| Failure | Result |
| --- | --- |
| Nym tunnel down | Protected requests are not made |
| Chain or RPC unavailable | No grant, no redemption |
| Database or object storage unavailable | Errors; nothing is granted |
| Queue delivery fails | The reconcile job picks the operation up |
| One Nym relay down | The next one carries the calls; with none left, operations wait |
| Transaction stuck | The same signed bytes are rebroadcast; a new one is built only when the old one can no longer land |
| Scheduler stops | Maintenance delays; access decisions are unaffected |
