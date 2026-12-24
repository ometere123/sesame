---
title: Private transport
group: Concepts
order: 14
summary: The six protected flows, the fail-closed rule and what is not protected.
---
Holder requests that could reveal who is interested in a gate go through the [Nym](https://nym.com) mixnet using `mix-fetch`. There is one code path for them, and it has no fallback: if the tunnel is not ready, nothing is sent.

## Protected flows

| Flow | Request | Destination |
| --- | --- | --- |
| F1 | Gate root, action state, ticket confirmation | BNB testnet RPC |
| F2 | Policy, challenge, enrolment | Gate service |
| F3 | Whole-group snapshot | Gate service |
| F4 | Proof verification | Gate service |
| F5 | Protected content | Gate service |
| F6 | Redemption submission and status | Gate service |

## Enforced three ways

1. **One transport.** HTTPS only, to an explicit list of origins, with redirects refused and cookies and referrers forbidden.
2. **Lint rules** ban `fetch`, `XMLHttpRequest`, `WebSocket` and beacons in holder code.
3. **Content Security Policy.** The page's `connect-src` does not list the service or the RPC, so the browser itself refuses a direct request. The [routing page](/routing) tries one and shows the refusal.

## What the destination receives

A request through the mixnet reaches the service with no `Origin` or `Referer`, and with a `User-Agent` and `Accept-Language` fixed by the Nym client, the same for every visitor. Measured with a marker browser identity; see `evidence/public/preflight-nym.json`. The body of a request, and when requests arrive, are still visible to the service.

## Not protected

| Connection | What it reveals |
| --- | --- |
| Loading this website and its circuit files (Vercel) | Your IP address and which page you opened. Gate identifiers stay after the `#` and are not sent. The circuit files are asked for as the page opens, not when you prove, so the request does not mark that moment. |
| Nym topology lookup (Nym validator) | Your IP address, and that you are about to use Nym |
| The connection to your Nym entry gateway | Your IP address, to that gateway and your network provider |
| Block explorer links you open | Your IP address and what you looked up |

A global observer able to watch both ends of the mixnet is out of scope.

## The relayer's transactions

The service's relayer also reaches the chain through Nym. The Cloudflare Worker cannot open a mixnet tunnel, so it hands each call to one of its relays, which can: simulate, estimate, broadcast, receipt and finality. If the relay or the tunnel is down, the operation waits; it is never sent another way. The relay accepts only this relayer's calls to these contracts, and each redemption status says which route was used.

What this does and does not hide:

- The chain node does not see the service's server address. The relayer's chain address is public in any case.
- The request from the Worker to the relay is ordinary HTTPS, so the relay's host sees the calls and signed transactions, which are public once sent.
- The Worker's own reads used to decide access go directly to the node. No member's address is part of them.
- A dishonest relay could misreport an operation's progress. It cannot grant access, and you can confirm a ticket from the chain yourself.

## Checking a new tunnel

After the tunnel is built, the application sends one health request through it, with no holder data. If nothing answers, the tunnel is closed and the page asks for a reload. Nothing is retried outside the mixnet.

## Connection states

| Shown as | Meaning | What you can do |
| --- | --- | --- |
| Not connected | No tunnel yet | Connect |
| Connecting | A tunnel is being built | Wait |
| Connected and verified | A request has been answered through this tunnel | Use the protected actions |
| Connection degraded | The last request got no answer | Check again, or reload for another gateway |
| Reconnecting | The page was reloaded to get another gateway | Wait |
| Connection unavailable | No tunnel, or a dead one | Retry or reload |

A request that gets no answer fails with **Operation failed safely**. It is not retried by itself and never sent directly.
