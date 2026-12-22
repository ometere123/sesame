# Routing report

Which connections Saesame makes, which of them go through the Nym mixnet, what was measured and how to repeat it. Figures are from automated runs on GitHub-hosted runners with a real tunnel and BNB testnet; the run links are inside each JSON file.

## Protected flows

Every one uses the single strict transport (`@nymproject/mix-fetch` 3.1.2 over HTTPS to an allowlisted origin). If the tunnel is not ready, the call throws.

| Flow | Request | Destination | Sent | What the destination sees |
| --- | --- | --- | --- | --- |
| F1 | Chain reads: gate, action, ticket | BNB testnet RPC | Gate and action identifiers | A Nym exit address and public identifiers |
| F2 | Policy and one-time challenge | Gate service | Gate identifier, audience | Exit address |
| F3 | Whole group download | Gate service | Gate identifier, epoch | Exit address; identical bytes for every holder |
| F4 | Proof verification | Gate service | Proof and public values | Exit address; no secret, position or wallet |
| F5 | Protected content | Gate service | Five-minute grant | Exit address |
| F6 | Redemption and status | Gate service | Proof, nullifier, ticket commitment; status token | Exit address |

Before F1, the application and Field Library send one `GET /v1/health` through the new tunnel to check that it carries traffic. It holds no holder data. If nothing answers in 20 seconds, the tunnel is closed and the page asks for a reload.

Field Library also sends its grant to its own server (`/api/desk`) through the same transport, and leaves that path out of its `connect-src`. Practice sessions and issuer console calls use the same transport. 
After F6 the service's relayer sends the transaction. Its chain calls go to a relay (`relay/`, on Vercel) that sends them on to the RPC node through its own Nym tunnel, so the node sees a mixnet exit for them too. The Worker reaches the relay over ordinary HTTPS; the relay accepts only this relayer's calls to these contracts. If the tunnel does not answer, the write waits: there is no direct route. After a call the relay keeps that tunnel in use for up to a minute, so the calls of one transaction and the next share one exit.

## Outside the mixnet

| Connection | Goes to | Reveals |
| --- | --- | --- |
| Page, scripts, fonts | Vercel | Visitor address and page. Gate identifiers stay after the `#` and are not sent. |
| Proving circuit files | Vercel (same origin) | That someone opened a page that can prove; fetched as the page opens, never during a proof; identical for everyone |
| Nym topology lookup | Nym validator | Visitor address, and that they use Nym |
| Gateway WebSocket | A Nym entry gateway | Visitor address and traffic volume, not destination |
| Block explorer links | BscScan | An ordinary visit, only if clicked |
| DNS | Visitor's resolver | Names of the frontend and Nym hosts |

Between servers, and carrying nothing about a holder's network:

| Connection | Why it is direct |
| --- | --- |
| Gate service reading the chain before it admits or serves | Every decision needs the current finalized root within one request; the node sees the service's address |
| Gate service to the relay | The relay holds the tunnel; a Worker cannot run Nym itself |
| Field Library's server and an integrator's server reading the chain | Their own lookup, about their own requests |
| Scheduled jobs | Upkeep by the service; they grant no access |

No analytics, third-party fonts or wallet connection are used.

## Source address

The benchmark asked an echo service what address it saw, directly and through Nym, from the same machine.

| Route | Address (masked) |
| --- | --- |
| Direct | 20.x.x.x |
| Through Nym | 91.x.x.x |

## What else the destination receives

The probe asked a header echo what arrived, from a browser set to a marker user agent (`SaesameProbeMarker/1.0`) and the French locale.

| Header | Sent directly | Sent through Nym |
| --- | --- | --- |
| `User-Agent` | the browser's own (the marker) | a fixed Chrome 131 string built into the Nym client |
| `Accept-Language` | `fr-FR` | `en-US,en;q=0.9`, fixed |
| `Origin`, `Referer` | the page's address | not sent |
| `Sec-CH-UA`, `Sec-Fetch-*` | sent | not sent |

So through Nym the service is not told which browser, language or site a request came from by its headers. The request body and the order and timing of requests still reach it. Source: `evidence/public/preflight-nym.json`, commit `31ba4d2`.

## Latency

30 trials per flow and route, alternating order, identical requests; time from send to last byte. No failures on either route. Milliseconds.

| Flow | Request | Direct median | Direct p95 | Nym median | Nym p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| F1 | `eth_call` | 68 | 112 | 824 | 1131 |
| F1 | `eth_getBlockByNumber` | 66 | 81 | 905 | 1149 |
| F2 | policy | 147 | 3465 | 1143 | 1980 |
| F2 | challenge | 217 | 3531 | 1206 | 1461 |
| F3 | group download | 148 | 246 | 1177 | 1599 |
| F4 | proof verification | 265 | 335 | 2173 | 2596 |
| F5 | protected content | 198 | 248 | 1238 | 1442 |
| F6 | redemption status | 68 | 99 | 921 | 1382 |

Cold tunnel setup in this run: 6.6 s (up to 19 s in other runs). Local proof generation, not a network step: 468 ms median. Times through the mixnet differ a good deal from run to run with the gateway and exit chosen.

F6 submission is measured once per run, not 30 times, because each credential can redeem only once; the live journeys show it succeeding through Nym.

Source: `evidence/public/routing-benchmark.json`, commit `31ba4d2`, [run](https://github.com/ometere123/sesame/actions/runs/51126252114). Method and script: `tests/routing/bench.mjs`. The direct baseline is a test page with web security off; the application has no direct mode.

## Fail closed

| Case | Result |
| --- | --- |
| Request before connecting | Refused |
| Request after disconnecting | Refused |
| Gateway carrying nothing (observed for real) | Requests timed out and nothing was sent directly. The application now detects this at connect and asks for a reload. |
| Redirect from a protected origin | Refused |
| Destination not on the allowlist | Refused |
| Direct requests to protected hosts seen on the wire during a mixnet run | 0 |

## Trying to get around it

`pnpm test:routing` runs against the deployed application and Field Library and injects direct requests from the page.

| Vector | Result |
| --- | --- |
| fetch, XHR, beacon, EventSource, image, script, stylesheet, frame, video, font, worker fetch, form post | Blocked by the browser, with positive evidence for each |
| WebSocket to the service | Allowed by policy: Nym gateways have no fixed names. The application never opens one. |
| Top-level navigation | Reaches the server and gets `401`. The policy cannot block navigation. |
| Protected resource without a grant | `401` |
| Source code using another network call | None outside the listed allowlist |

An earlier version allowed `'strict-dynamic'`, which let an injected script element load from the service. The test found it, the directive was removed, and it now shows as blocked. See `evidence/public/bypass.json`.

## Repeat it

```bash
pnpm install && pnpm build
pnpm test:routing                 # any network
node tests/routing/bench.mjs      # needs a network that can reach Nym gateways
```
