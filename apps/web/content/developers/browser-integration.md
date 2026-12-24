---
title: Browser integration
group: Guides
order: 10
summary: Security policy, client-only boundaries, loading states and failures.
---
## Keep it in the browser

The transport uses WebAssembly and a worker, and proofs need the holder's secret. In a server-rendering framework, import the SDK only from client components and load it on demand. Do not prefetch or render protected data on a server: the server would be the one making the request.

```ts
const sdk = await import('@saesame/sdk'); // inside an effect or event handler
```

## Set a Content Security Policy

This is what turns "we use Nym" from a promise into something the browser enforces. Leave your service and RPC **out** of `connect-src`.

```
default-src 'self';
script-src 'self' 'nonce-…' 'wasm-unsafe-eval';
connect-src 'self' https://validator.nymtech.net https://*.nymtech.net wss://*:9001;
worker-src 'self' blob:;
object-src 'none'; base-uri 'none'; frame-ancestors 'none'
```

Do not add `'strict-dynamic'`: it opens a way around `connect-src`. Full policies and the reasoning are in [CSP and CORS](/developers/csp-and-cors).

## Show the states

| State | Show |
| --- | --- |
| Page opened | Call `client.prepare()`: it loads the Nym client and the circuit files from your own host and contacts no one else |
| Tunnel connecting | Progress; protected controls disabled |
| Tunnel failed | That nothing was sent. One page can build one tunnel, so retrying means reloading: do it by yourself once or twice, count it, then ask |
| Proving | A few seconds of local work |
| `REVOKED`, `GATE_PAUSED` | Final answers, not retries |
| `STALE_ROOT`, `CAPABILITY_EXPIRED` | Offer to run the step again |

Use the `onStep` callback: it reports the flow, label, duration and error code of each protected step, and nothing identifying.

## Store claims before submitting

`prepareClaim` returns the ticket secret. Persist it, then call `submitClaim`. If the page closes in between, submit the same claim again.

## Render content as text

Protected resources are plain text written by an issuer. Never inject them as markup.
