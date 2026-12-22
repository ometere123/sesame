---
title: API conventions
group: Get started
order: 2
summary: Envelope, errors, idempotency, limits and versioning.
---
The HTTP API is what the SDK speaks. Holder applications should use the SDK: calling the API directly from a page reveals the holder's address, and the service sends no CORS headers, so a browser cannot read the reply anyway.

## Envelope

Every response but the snapshot document uses one shape.

```json
{ "ok": true, "data": { }, "requestId": "9f2c1a7b4e0d" }
```

```json
{ "ok": false, "error": { "code": "STALE_ROOT", "message": "Membership changed. Refresh and prove again.", "retryable": true }, "requestId": "9f2c1a7b4e0d" }
```

Branch on `error.code`, never on the message. `retryable` says whether repeating the flow from the start can help. All codes are in the [error reference](/developers/errors).

## Requests

JSON bodies, at most 16 KiB (256 KiB for gate creation). Objects are strict: an unknown field is rejected. Large integers, such as roots and nullifiers, are decimal strings. Hashes and identifiers are lowercase `0x` hex.

## Idempotency

`POST /v1/redemptions` is safe to repeat with the same body: you get the same operation back, never a second transaction. A challenge is single-use, so a failed verification needs a new challenge.

## Rate limits

Limits are a shared budget per gate per minute, deliberately not keyed on a holder or address:

| Route | Per minute |
| --- | --- |
| Challenges | 240 |
| Verification | 240 |
| Redemptions | 60, with at most 50 unfinished at once |
| Enrolment (all gates) | 60 |

Exceeding one returns `RATE_LIMITED`.

## Versioning

Paths are under `/v1`. Documents carry a version field (`v: 1`). Contracts have no upgrade path: a new contract version would be a new deployment with new addresses.
