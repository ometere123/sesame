---
title: Privacy limitations
group: Security
order: 22
summary: What can still identify you, stated plainly.
---
Saesame reduces what is revealed. It does not make you invisible.

## Small groups

"One of 3 members" is weak anonymity; "one of 1" is none. The member count of every epoch is visible. Check it.

## Timing

If you enrol and log in immediately, or are the only member active at an hour, timing narrows the set. Redemption times are public on chain.

## One visit, one exit

One tunnel serves a whole visit, so your login, your reading and a claim made in the same visit reach the service from the same mixnet exit, close together. The service can tell they came from one visit, and the claim's nullifier is public on chain. It still does not learn which member or which address that visit was. Reload between actions if they should not be tied to each other.

## The issuer

The issuer knows who received each invitation and therefore which commitment is yours. The service stores a random number for each invitation next to the commitment it let in, so that an organiser can keep names of their own; the names themselves are encrypted in the organiser’s browser and never sent. A proof does not tell them which commitment acted, but an issuer who publishes a tiny or per-person group can find out. An issuer can also admit the same person twice, or refuse someone.

## One person, one ticket

"Once per credential" is not "once per person". Preventing duplicate credentials is the issuer's job.

## Joining with a wallet

In a group that lets wallets in, the service sees your wallet’s address and your card together, once, when you join. It keeps keyed fingerprints instead of the address, and later visits and claims contain nothing of the wallet. You trust the service to forget the rest: whoever holds both its database and its signing key can test whether a known address brought a card. Your wallet is public on BNB testnet with everything it ever did, and its maker sees that you opened it on this site. Use a wallet that is not tied to your name, or ask for an invitation.

## Telegram groups

Joining a group’s Telegram chat shows your Telegram account to everybody in it, and Telegram itself sees your address: it does not use Nym. The service learns that some member asked for a pass and, a little later, which account used one. It keeps no link between the two, and the proof for it has nothing in common with your logins and claims. In a small group, or if you are the only one to join that day, the time alone can give you away.

## When a membership ends

The public group file never says when a membership ends. Everybody can still see on chain that some places became empty on a given day. End dates are rounded to the end of a day so that they do not repeat the moment somebody joined.

## Content

Whatever you do after you gain access, such as typing your name into a document, is outside this system.

## Your device and browser

A compromised browser or extension sees everything you do. Redemption receipts, including ticket secrets, are stored encrypted under the credential that made them, so they are only as strong as your passphrase. While the credential is unlocked, code running in the page can read them. The guided demo keeps its throwaway secrets for the life of the tab.

## The network

See [what is not protected](/docs/private-transport). Your network provider can tell that you use Nym.

## What the page policy does not cover

The browser's Content Security Policy blocks direct requests to the gate service and the chain node from scripts, images, frames, forms and workers. It does not cover opening a link to the service or DNS lookups. WebSocket connections are limited to port 9001, the one Nym gateways use, but on that port they must stay open to any host because gateways have no fixed names. The service does not listen there. The application opens none of these to the service, and `pnpm test:routing` records each case.

## Reliability

A Nym tunnel can come up through a gateway that then carries no traffic. The application checks each new tunnel. If it carries nothing, the page says so and reloads itself for another gateway, at most twice, then asks you. A gateway can also fail later. This has been observed in testing: three times in automated runs: a whole tunnel carrying nothing, a single request lost during benchmark setup, and the first request of a consumer application journey.

## One person, again

The issuer can revoke and re-admit a person with a new credential. The new one has not redeemed anything.

## Shared limits

Rate limits are counted per gate or for the whole service, never per person or address, because the service has nothing to count a person by. Someone can therefore use up a gate's allowance for a minute, or the guided demo's allowance for a day. Demo sessions cannot spend the last 0.005 tBNB of the relayer budget, so they cannot stop members' redemptions.

## Server limits

Some service requests use more CPU time than the Cloudflare Workers Free plan allows for a single invocation. None has failed, but that plan is not claimed to be sufficient.

## Testnet and review

The deployment is on a testnet, has not been independently audited, and may be reset.
