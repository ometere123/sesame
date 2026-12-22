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

## The issuer

The issuer knows who received each invitation and therefore which commitment is yours. A proof does not tell them which commitment acted, but an issuer who publishes a tiny or per-person group can find out. An issuer can also admit the same person twice, or refuse someone.

## One person, one ticket

"Once per credential" is not "once per person". Preventing duplicate credentials is the issuer's job.

## Content

Whatever you do after you gain access, such as typing your name into a document, is outside this system.

## Your device and browser

A compromised browser or extension sees everything you do. Redemption receipts, including ticket secrets, are stored unencrypted in the browser.

## The network

See [what is not protected](/docs/private-transport). Your network provider can tell that you use Nym.

## Testnet and review

The deployment is on a testnet, has not been independently audited, and may be reset.
