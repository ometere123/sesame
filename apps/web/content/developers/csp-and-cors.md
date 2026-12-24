---
title: CSP and CORS
group: Guides
order: 10
summary: The policy that makes the browser enforce private transport, and why CORS plays no part.
---
## The policy this application ships

The service and the BNB RPC are deliberately absent from `connect-src`, so the browser refuses a direct request to them even if code tries. This is the file in production:

<!-- include: apps/web/src/proxy.ts -->

## Do not add `strict-dynamic`

With `'strict-dynamic'`, a script element created by already-running code may load from any host. A request to the gate service made that way reveals the visitor's address. The routing test found exactly this in an earlier version of this application, which is why the policy above names its sources without it.

## A static host

For an application without per-request nonces, such as the separately hosted example:

<!-- include: examples/external-host/vercel.json -->

## What the policy does not cover

Navigations are not limited by `connect-src`: a link or `location` change to the service would leave directly. Do not link to protected URLs.

## WebSockets and gateway ports

Nym gateways have no fixed host names, so the policy cannot list them. It can limit the port: `wss://*:9001` is the one every gateway with TLS announced when the public directory was last read, and `pnpm test:routing` reads it again. A socket to your service on its usual port is therefore refused.

A gateway that announces another port cannot be used under this policy. The Nym client picks one at random, so the setup fails, and a new page picks another: this application reloads itself for that, at most twice, and says so. `pnpm test:preload` shows both cases with the real Nym client. If gateways move to another port, add it to the policy; do not go back to `wss:`.

See [privacy limitations](/docs/privacy-limitations).

## CORS

Requests made through the mixnet are not browser requests: the exit gateway makes the HTTPS connection, so no `Access-Control-Allow-Origin` header is needed and the service sends none. That also means a page that tries the direct route cannot read the answer.

CORS is therefore not what decides who may use a gate. The audience in the signed challenge and in the grant does; see [gates and audiences](/developers/gate-configuration).

## Test it

Run `pnpm test:routing` against your deployment. It tries fetch, XMLHttpRequest, beacons, images, frames, scripts, styles, fonts, workers and more, and records which the browser blocked.
