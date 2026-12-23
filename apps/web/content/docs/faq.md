---
title: Frequently asked questions
group: Help
order: 41
summary: Short answers to the usual questions.
---
## Do I need a wallet?

No. A relayer submits transactions, and nothing here holds value.

## Why not just use a token gate?

A token gate reveals a wallet, and with it that wallet's history. Saesame reveals only that an eligible member is present.

## Can the service tell that two logins were the same person?

Not from the proofs. It can still observe timing, and with a very small group that may be enough. See [privacy limitations](/docs/privacy-limitations).

## Why is Nym mandatory?

Without it the service and the chain node see your address next to your request, which undoes much of what the proof hides. A silent fallback would be worse than an error.

## Can the issuer remove me?

Yes. That is what issuing membership means. Revocation is visible as a new epoch.

## Is this production ready?

No. It is a testnet release without an independent audit.

## Can I use it with my own gate?

Yes, in two ways. The owner of the hosted testnet service can give you an organiser key, which lets you run your own groups on it. Or deploy your own copy: the source is MIT licensed and the contracts keep each issuer’s gates apart.
