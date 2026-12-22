---
title: Issuer guide
group: Start here
order: 3
summary: Create a gate, admit members, publish, revoke and pause.
---
The issuer console at [/issuer](/issuer) manages gates. It needs the administration token of the deployment, which is held in memory for the tab and never stored.

> This is a single-issuer testnet deployment: one signing key, one administration token. Running your own issuer means deploying your own service. The contracts already separate gates by issuer address.

## Create a gate

A gate has a name, the application origins allowed to request access, protected resources, one-use actions and a plain statement of who decides eligibility. Holders see that statement before they enrol, so say it honestly.

The gate identifier is derived from your issuer address and the gate name, so it cannot be taken by someone else.

## Admit members

1. Create invitations. Each is single-use and expires after 24 hours.
2. Deliver each one to one person, over a channel you already trust.
3. When people have enrolled, **publish**. A new group is built and its root is anchored on chain. Members can log in once that transaction is final.

Publish in batches where you can. A group that grows one member at a time, published after each, tells an observer of the chain when each enrolment happened.

## Revoke

Revoking replaces the member's leaf with zero, so other positions do not move, and publishes the next epoch. There is no grace period: every proof and grant made under the old epoch stops working, including those of members who are still eligible. They simply prove again.

A redemption already recorded on chain stays recorded.

## Pause

Pausing is an on-chain flag. A paused gate grants nothing and accepts no redemption until resumed.

## What you learn, and what you do not

You see commitments, invitation redemptions, member counts and how many redemptions happened. You do not see which member logged in or redeemed. Do not try to recover that by publishing a group of one, or a distinct group per person: the member count is public on chain and in the snapshot, and holders can see it.
