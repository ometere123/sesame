---
title: Quickstart
group: Get started
order: 1
summary: Add Saesame login to a browser application.
---
The SDK gives your application the same client the Saesame app uses: strict Nym transport, chain reads, local proofs and the holder flows.

## Install

```bash
npm install @saesame/sdk
```

[`@saesame/sdk`](https://www.npmjs.com/package/@saesame/sdk) is an ES module with TypeScript declarations. Version 0.4.1 is the current testnet release; do not use 0.2.1 or earlier.

## Host the circuit files

Copy `semaphore-10.wasm` and `semaphore-10.zkey` from the package's `artifacts/` folder to your own static hosting. The SDK checks their SHA-256 hashes before use.

## Sign a holder in

<!-- include: examples/holder-login.ts -->

## Get your origin allowed

A grant is bound to an origin. The gate's policy must list yours, and the service must allow it. On the hosted service, only the Saesame application and its example application are allowed, so to use your own origin you [deploy your own service](https://github.com/ometere123/sesame).

## Next

- [Browser integration](/developers/browser-integration): security policy, loading and errors.
- [Verify grants on your server](/developers/verify-grants).
- [SDK reference](/developers/sdk).
