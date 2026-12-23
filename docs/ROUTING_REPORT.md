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
After F6 the service's relayer sends the transaction. Its chain calls go to a relay (`relay/`, on Vercel) that sends them on to the RPC node through its own Nym tunnel, so the node sees a mixnet exit for them too. The Worker reaches the relay over ordinary HTTPS; a relay accepts only the listed relayer keys' calls to these contracts. If its tunnel does not answer, the Worker asks the next configured relay. If none answers, the write waits: every configured address is a Nym relay and there is no direct route. After a call the relay keeps that tunnel in use for up to a minute, so the calls of one transaction and the next share one exit.

## Outside the mixnet

| Connection | Goes to | Reveals |
| --- | --- | --- |
| Page, scripts, fonts | Vercel | Visitor address and page. Gate identifiers stay after the `#` and are not sent. |
| Proving circuit files | Vercel (same origin) | That someone opened a page that can prove; fetched as the page opens, never during a proof; identical for everyone |
| Nym topology lookup | Nym validator | Visitor address, and that they use Nym |
| Gateway WebSocket | A Nym entry gateway | Visitor address and traffic volume, not destination |
| Block explorer links | BscScan | An ordinary visit, only if clicked |
| A browser wallet's own connections | Servers its maker chose | Visitor address and that the wallet was opened here; only in groups that let wallets in, and only after pressing the button |
| Telegram links | `t.me` and the Telegram app | Visitor address, their Telegram account and the one-time pass in the link, only if clicked |
| DNS | Visitor's resolver | Names of the frontend and Nym hosts |

Between servers, and carrying nothing about a holder's network:

| Connection | Why it is direct |
| --- | --- |
| Gate service reading the chain before it admits or serves | Every decision needs the current finalized root within one request; the node sees the service's address |
| Gate service to the relays | A relay holds the tunnel; a Worker cannot run Nym itself. The owner's console also reads each relay's public `/health` |
| Field Library's server and an integrator's server reading the chain | Their own lookup, about their own requests |
| Gate service to `api.telegram.org`, and Telegram to its webhook | The Telegram door, an approved exception. Telegram account and chat ids only; no proof, card or pass |
| Scheduled jobs | Upkeep by the service; they grant no access |

A wallet signs inside the browser; the page itself makes no request to a wallet service. The wallet's address and signature go to the gate service through Nym as part of F2.

No analytics, third-party fonts or wallet relay are used.

## Source address

The benchmark asked an echo service what address it saw, directly and through Nym, from the same machine.

| Route | Address (masked) |
| --- | --- |
| Direct | 68.x.x.x |
| Through Nym | 137.x.x.x |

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
| F1 | `eth_call` | 35 | 89 | 702 | 963 |
| F1 | `eth_getBlockByNumber` | 24 | 62 | 710 | 1652 |
| F2 | policy | 294 | 1130 | 929 | 4228 |
| F2 | challenge | 351 | 568 | 1082 | 1550 |
| F3 | group download | 204 | 298 | 933 | 1180 |
| F4 | proof verification | 484 | 3837 | 1965 | 5372 |
| F5 | protected content | 330 | 414 | 1032 | 1347 |
| F6 | redemption status | 93 | 137 | 738 | 945 |

Cold tunnel setup in this run: 5.4 s (up to 19 s in other runs). Local proof generation, not a network step: 480 ms median. Times through the mixnet differ a good deal from run to run with the gateway and exit chosen.

F6 submission is measured once per run, not 30 times, because each credential can redeem only once; the live journeys show it succeeding through Nym.

Source: `evidence/public/routing-benchmark.json`, commit `3b269b3`, [run](https://github.com/ometere123/sesame/actions/runs/51159926290). Method and script: `tests/routing/bench.mjs`. The direct baseline is a test page with web security off; the application has no direct mode.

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
| WebSocket to the service | The recorded run is of the release whose policy allowed any `wss:` host. The policy is now `wss://*:9001`, so a socket to the service or RPC on their own port is blocked, and one to port 9001, where neither listens, is allowed. `pnpm test:routing` expects this and has to be run again on the deployed release. |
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
