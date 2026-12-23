---
title: Automate an issuer
group: Guides
order: 16
summary: Invite, publish, renew and revoke from your own operator tool.
---
<!-- include: examples/issuer-admin.ts -->

`adminToken` is any access key. What it may do depends on its role, and `issuer.getAccount()` says which one it has:

| Role | Calls |
| --- | --- |
| `helper` | `getAccount`, `listGates`, `createInvitations` for the gates assigned to it |
| `organiser` | Everything about its own gates and helpers, within its limits |
| `owner` | Everything, plus organisers, transfers, web sites, relayers and reviewer passes |

A gate that belongs to somebody else answers `NOT_FOUND`, the same as one that was never made. A key without the right gets `FORBIDDEN`, a suspended one `SUSPENDED`, and a used-up limit `LIMIT_REACHED`.

`publish` and `revoke` return as soon as the operation is queued. Poll `listOperations` until it is `confirmed` before telling members. While one update is pending for a gate, further ones return `UPDATE_IN_PROGRESS`.

## Who is waiting, and until when

An invitation is spent by `enroll`, which leaves the commitment **waiting**. Only `publish` lets waiting commitments in: revocations and the expiry job never do. `listMembers` returns each commitment with its state, the random id of the invitation it used and its end date.

`createInvitations(gateId, count, { validDays, memberDays })` sets how long the link works and how long the membership lasts. `renew(gateId, commitments, memberDays)` moves the end. Ends fall at the end of a UTC day so that they say little about when somebody joined, and they are never part of the public snapshot.

Ended memberships are removed by the hourly cleanup job: everybody whose time is up in a gate goes in one root update, and at most three gates are handled per run. Until that root is final the commitment can still be used.
