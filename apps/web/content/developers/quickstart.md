---
title: Quickstart
group: Get started
order: 1
summary: From an empty folder to members-only content on your own web site.
---
The SDK gives your application the same client the Saesame app uses: strict Nym transport, chain reads, local proofs and the holder flows.

## Start from a working page

`examples/quickstart` is a complete site with nothing extra: one page, one script, its security policy.

```bash
git clone https://github.com/ometere123/sesame && cp -r sesame/examples/quickstart my-site && cd my-site
npm install
npm run dev
```

The rest of this page explains its parts, for adding them to a site you already have.

## Get your site allowed

A grant is bound to one web site. The service has to allow yours and the group has to name it.

1. An organiser opens [Web sites](/issuer/websites) and asks for `https://your-site.example`. `http://localhost` with a port works while you build. `issuer.requestWebsite(origin)` does the same.
2. The owner of the service allows it. Until then the site is refused.
3. The organiser makes a group and ticks the site. A group's sites are fixed when it is made, so a group that exists already cannot get a new one.

To decide about sites yourself, [run your own service](https://github.com/ometere123/sesame/blob/main/docs/DEPLOY.md).

## Install

```bash
npm install @saesame/sdk
```

[`@saesame/sdk`](https://www.npmjs.com/package/@saesame/sdk) is an ES module with TypeScript declarations. Version 0.4.1 is the current testnet release and 0.5.0 is [prepared](/developers/changelog); this page works with both. Do not use 0.2.1 or earlier.

## Host the circuit files

Copy `semaphore-10.wasm` and `semaphore-10.zkey` from the package's `artifacts/` folder to your own static hosting. The SDK checks their SHA-256 hashes before use.

## Sign a holder in

<!-- include: examples/holder-login.ts -->

## The page

<!-- include: examples/quickstart/src/main.ts -->

## Its security policy

<!-- include: examples/quickstart/vercel.json -->

The service and the BNB node are missing from `connect-src` on purpose. The browser then refuses any request to them that does not go through Nym. Why each part is there: [CSP and CORS](/developers/csp-and-cors).

## If it does not work

| You see | Reason |
| --- | --- |
| `FORBIDDEN` | The site is not allowed, or the group does not name it. Scheme and port count. |
| `REVOKED` | The card is not in the group's current list. Was it published? |
| `ISSUER_UNTRUSTED` | The group belongs to another service than the one in `trustedIssuers`. |
| `status` is `failed` | Nym did not connect. Nothing was sent. Reload to try another gateway. |

## Next

- [Browser integration](/developers/browser-integration): security policy, loading and errors.
- [Verify grants on your server](/developers/verify-grants).
- [SDK reference](/developers/sdk).
