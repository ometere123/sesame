---
title: One-use action tickets
group: Concepts
order: 13
summary: A non-financial, one-per-credential record on BNB testnet.
---
An **action** is something each member may do once: claim a workshop seat, cast an intent, register for a cohort. It has a capacity and a deadline and moves no value.

## The ticket

Your browser creates a random **ticket secret** and records only its hash on chain. Later, showing the secret shows the ticket is yours, without linking it to your place in the group.

## Relayed, so you need no wallet

The browser sends the proof to the service through Nym. The service checks it with the verifier contract, then a relayer account submits `ActionGate.redeem`. The relayer cannot change the outcome: the proof binds the action and the ticket commitment. It can delay or refuse to submit, and anyone else can submit the same proof with the same result.

## Status

The application shows three steps: **sent** (a relayer sent the transaction), **on chain** (a block holds it) and **final** (that block can no longer change). You can close the page: the claim goes on without it, and the page picks it up again when you come back.

Behind them, the service reports:

| Status | Meaning |
| --- | --- |
| queued | Accepted, waiting for the relayer |
| submitted | Signed transaction stored and broadcast |
| reconciling | Being rebroadcast or re-examined |
| confirmed | Receipt is in a finalized block |
| rejected | Will never happen; a reason is given |

Do not take the service's word for `confirmed`. The application reads `ticketOf` from finalized state itself, and so can you: see [auditing](/developers/auditing).
