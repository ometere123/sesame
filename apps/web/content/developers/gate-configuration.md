---
title: Gates and audiences
group: Guides
order: 9
summary: What a gate is made of, what is fixed at creation and what an audience really binds.
---
## What you declare

An issuer creates a gate once, in the [console](/issuer) or with `createGate`.

| Field | Limits | Notes |
| --- | --- | --- |
| `name` | 3 to 40 of `a-z 0-9 -` | Unique. The gate identifier is derived from your issuer address and this name. |
| `title` | 80 characters | Shown to holders. |
| `issuerStatement` | 400 characters | Who decides eligibility, shown before enrolment. |
| `audiences` | 1 to 8 origins | Applications that may request access. Each must be allowed by the service: see below. |
| `resources` | Up to 16 | Text documents, up to 32,000 characters, each readable from a subset of the audiences. |
| `actions` | Up to 8 | One-use actions with a deadline and a capacity of 1 to 10,000. |
| `members` | 1 to 1024 | Public commitments to start with. |

## What is fixed

The title, statement, audiences, document identifiers and titles, and action identifiers form the policy. Its hash is anchored on chain and checked by every holder, so the service cannot quietly change what a gate means.

| Changes later | Never changes |
| --- | --- |
| Membership (each change is a new epoch) | Audiences |
| Paused or open | Which documents and actions exist |
| The text of a document | Action deadline and capacity |

To change something in the right column, create a new gate.

## Audiences

A login proof is bound to the audience named in the challenge, and the grant carries it. A grant made for one application is refused by another.

An audience is stated by the client software. It does not stop a malicious application that has somehow obtained a holder's secret; it stops a proof or grant made for one application being replayed at another.

## Which sites a service allows

The origins in `APP_ALLOWED_ORIGINS` are allowed for every gate. Any other belongs to one organiser: they ask for it, the owner allows it, and it can then be named by that organiser's gates only. If the owner takes it back, the next challenge for it is refused, also on gates that name it. A gate transferred to another organiser takes the sites it names along.

## Group size

Anonymity is among the current members. With three members, "one of us" says little. Tell holders how large the group is, and do not split people into many small gates.
