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

`POST /v1/redemptions` is safe to repeat with the same body: you get the same operation back, never a second transaction. A challenge grants access once; after a failed verification, request a new one.

## Rate limits

Limits are shared per gate per minute, deliberately not keyed on a holder or address. A request that is invalid is refused before any limit is counted.

| Route | Per minute without work | Further, with proof of work |
| --- | --- | --- |
| Challenges | 120 | 480 |
| Redemptions | 30 | 120, with at most 50 unfinished at once |
| Public demo sessions | 0 | 10 (and 60 an hour, 200 a day) |
| Enrolment with a valid invitation | 120 | |

Verification has no shared limit: each challenge accepts three attempts.

When the free allowance is spent the answer is `ADMISSION_REQUIRED` and carries a puzzle:

```json
{ "code": "ADMISSION_REQUIRED", "admission": { "scope": "challenge:0x…", "window": 29871234, "bits": 17 } }
```

Find a `nonce` (lowercase hex, at most 48 characters) such that SHA-256 of `saesame-admission:v1|scope|window|nonce` starts with `bits` zero bits, and repeat the request with `"work": { "window", "nonce" }`. A solution works once and for about three minutes. The SDK does this by itself; `withAdmission` does it for requests you send yourself. Above the paid allowance the answer is `RATE_LIMITED`.

## Versioning

Paths are under `/v1`. Login is at protocol 2: challenge requests send `protocol: 2`, and older clients are refused with `CLIENT_UPGRADE_REQUIRED`. Documents carry a version field (`v: 1`). Contracts have no upgrade path: a new contract version would be a new deployment with new addresses.
