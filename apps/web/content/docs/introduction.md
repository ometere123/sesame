---
title: Introduction
group: Start here
order: 1
summary: What Saesame does, who it is for and what it does not claim.
---
Saesame is privacy-preserving access infrastructure. An organisation publishes a group of eligible members. A member later proves that they belong to it, without saying which member they are, over a network path that hides where they are.

## The problem it solves

Recurring access usually leaves a trail. A login names an account, a token gate names a wallet, and both reveal the network address the request came from. Saesame removes each of those from the holder's side:

| Usually revealed | With Saesame |
| --- | --- |
| Which person signed in | A zero-knowledge proof of membership, made in the browser |
| A wallet or account address | No wallet at all; a relayer pays testnet gas |
| The holder's IP address, to the service and the chain node | Protected requests go through the Nym mixnet, or they are not made |
| The same identifier across visits | Every login is bound to a new one-time challenge |

## Who does what

- **Issuer.** Decides who is eligible, admits and revokes members, and signs each new group root. Holds no funds.
- **Holder.** Keeps a random secret, encrypted in the browser. The issuer only ever sees its public commitment.
- **Gate service.** Checks proofs against the current on-chain root and serves protected content.
- **Relayer.** A capped testnet account that submits roots and redemptions.

## What you can do today

1. [Try the demo gate](/verify) with a public, fictional credential.
2. [Read what a request looks like on the wire](/routing), and run the routing check in your own browser.
3. [Integrate the SDK](/developers/quickstart) or [audit a gate yourself](/developers/auditing).

## Status

Saesame runs on **BNB Smart Chain testnet (chain 97)** only. It has **not been independently audited**. Nothing in it moves value, and it is not an identity system: an issuer decides what "eligible" means and is trusted to do so honestly. Read [privacy limitations](/docs/privacy-limitations) before relying on any property described here.
