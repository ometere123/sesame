---
title: Troubleshooting
group: Help
order: 40
summary: Common messages and what to do about them.
---
## The Nym tunnel does not connect

Setup can take longer than usual when a gateway is slow. If a gateway does not work, the page reloads itself to try another, at most twice, and tells you. After that, reload it yourself: each page selects afresh. Networks that block outbound WebSockets on non-standard ports will block Nym; try another network. Nothing is sent directly while you wait.

**The tunnel came up but carried nothing.** Some gateways connect and then pass no traffic. Each new tunnel is checked with one harmless request before anything else is sent; if it gets no answer the tunnel is closed. Reload the page to get another gateway. The Nym client cannot rebuild a tunnel without a reload.

## The first request is very slow

The first request through a new tunnel is the slowest, sometimes by many seconds. Later ones are usually one to three seconds.

## "This card is not in the group"

Either the organiser has not let you in yet, or your card was removed or its membership ended. [My card](/credentials) shows the groups you joined in this browser and where each stands. Check too that you unlocked the right card.

## "The group changed"

The organiser let somebody in or removed somebody while you were working. Run the step again; it reads the new group.

## "Already claimed"

This card has already claimed this benefit. That is permanent. If you claimed from another browser, the ticket is there.

## "Your access expired"

Grants last five minutes. Prove eligibility again.

## "BNB testnet could not be read"

The RPC node is unavailable through the current Nym exit. Retry shortly. Access stays closed meanwhile by design.

## A redemption stays queued

The relayer may be waiting for gas or for an earlier transaction. The status updates by itself; the claim is safe to submit again.

All codes are listed in the [error reference](/developers/errors).
