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
| F6 | Redemption and status | Gate service | Proof, nullifier, ticket commitment, and for a question the sealed answer; status token | Exit address |

Before F1, the application and Field Library send one `GET /v1/health` through the new tunnel to check that it carries traffic. It holds no holder data. If nothing answers in 20 seconds, the tunnel is closed and the page asks for a reload.

Field Library also sends its grant to its own server (`/api/desk`) through the same transport, and leaves that path out of its `connect-src`. Practice sessions and issuer console calls use the same transport, and so do these newer calls:

| Call | Flow | Sent | What the service sees |
| --- | --- | --- | --- |
| Joining from a link: enrolment, then asking whether the card is on the list yet | F2 | Invitation or card commitment | Exit address, one commitment |
| A wallet's challenge and enrolment | F2 | Card commitment; then the wallet's address and signature, once | Exit address, the wallet and the card together |
| A pass for the Telegram door | F4 | A proof with a scope of its own and the hash of the pass | Exit address; no account |
| Following a claim: sent, on chain, final | F6 | Status token | Exit address |
| Reading the answers of a closed question, and checking each one on chain | F6, F1 | Group and question, then the public number of each vote, the same for everybody | Exit address |
| Console: organisers, helpers, web sites, relayer funds | F2 | Access key | Exit address; the caller is a known party |

The break-in page makes no new kind of call. Its attempt to go around Nym is stopped by the browser, and the page then shows that nothing arrived.

After F6 the service's relayer sends the transaction. Its chain calls go to a relay (`relay/`, on Vercel) that sends them on to the RPC node through its own Nym tunnel, so the node sees a mixnet exit for them too. The Worker reaches the relay over ordinary HTTPS; a relay accepts only the listed relayer keys' calls to these contracts. If its tunnel does not answer, the Worker asks the next configured relay. If none answers, the write waits: every configured address is a Nym relay and there is no direct route. If a gas sponsor is configured, the same tunnel also carries two kinds of call to `https://bsc-megafuel-testnet.nodereal.io`: the question whether it pays for a transaction, and that transaction. The relay allows them only for the listed keys and these contracts, and the Worker has no other way to that host. It is not configured today. After a call the relay keeps that tunnel in use for up to a minute, so the calls of one transaction and the next share one exit.

## Outside the mixnet

| Connection | Goes to | Reveals |
| --- | --- | --- |
| Page, scripts, fonts | Vercel | Visitor address and page. Gate identifiers stay after the `#` and are not sent. |
| Proving circuit files | Vercel (same origin) | That someone opened a page that can prove; fetched as the page opens, never during a proof; identical for everyone |
| Nym topology lookup | Nym's directory, `https://validator.nymtech.net` | Visitor address, and that they use Nym. The client needs it to choose its route, so it cannot go through the route |
| Gateway WebSocket | A Nym entry gateway, `wss://` on port 9001 | Visitor address and traffic volume, not destination. This is the way into the mixnet |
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

The benchmark asked the echo service `https://api.ipify.org`, which answers with the address it sees, directly and through Nym, from the same machine (`tests/routing/bench.mjs`).

| Route | Address (masked) |
| --- | --- |
| Direct | 68.x.x.x |
| Through Nym | 137.x.x.x |

The exit address was looked up, unmasked, in the Nym network's own list of nodes during the run and matched a listed Nym node (`sourceIp.exitListedAsNymNode: true` in `routing-benchmark.json`). Only the masked form was written down.

## What else the destination receives

The probe asked the header echo `https://httpbin.org/headers` what arrived, from a browser set to a marker user agent (`SaesameProbeMarker/1.0`) and the French locale.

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

**Tunnel setup, once per page and not part of any figure above:** 5.4 s in this run. One run says little about that, so it is measured on its own below. Local proof generation, not a network step: 480 ms median. Times through the mixnet differ a good deal from run to run with the gateway and exit chosen.

F6 submission is measured once per run, not 30 times, because each credential can redeem only once; the live journeys show it succeeding through Nym.

Source: `evidence/public/routing-benchmark.json`, commit `3b269b3`, [run](https://github.com/ometere123/sesame/actions/runs/51159926290). Method and script: `tests/routing/bench.mjs`. The direct baseline is a test page with web security off; the application has no direct mode.

## The first connection

Timed from connecting to the first answer through the tunnel, in a new browser each time, with the Nym code already loaded and the application's own settings (up to 10 exits, 15 seconds each). A failure is counted and not repeated; the application would reload and try again, at most twice.

| Tries | Connected | Median | 95th percentile | Fastest | Slowest | Did not connect |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 120 | 110 | 13.8 s | 21.3 s | 8.5 s | 41.7 s | 10 |

Two runs on one evening, on eight GitHub-hosted machines with Chromium. Source: `evidence/public/cold-starts.json`, with every try. Method and script: `tests/routing/cold-starts.mjs`. It signs in nowhere and causes no transaction.

Nothing here comes from a home or phone connection. The finished demo offers a report that can be added as such a result (`pnpm evidence:add-report`): its transactions are looked up on chain, only known fields are kept, and no address enters. None has been added yet.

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

The mechanism is the browser's: a Content-Security-Policy whose `connect-src` leaves out the service and the RPC, on top of one transport in the code and a lint rule against any other. `pnpm test:routing` runs against the deployed application and Field Library and injects direct requests from the page.

| Vector | Result |
| --- | --- |
| fetch, XHR, beacon, EventSource, image, script, stylesheet, frame, video, font, worker fetch, form post | Blocked by the browser, with positive evidence for each |
| WebSocket to the service | The recorded run is of the release whose policy allowed any `wss:` host. The policy is now `wss://*:9001`, so a socket to the service or RPC on their own port is blocked, and one to port 9001, where neither listens, is allowed. `pnpm test:routing` expects this and has to be run again on the deployed release. |
| Top-level navigation | Reaches the server and gets `401`. The policy cannot block navigation. |
| Protected resource without a grant | `401` |
| Source code using another network call | None outside the listed allowlist |

What this does not cover: top-level navigation, DNS, WebSockets to other hosts on port 9001, browser extensions, and anything outside the page. It holds against code in the page, not against a changed browser or a host that serves another policy.

An earlier version allowed `'strict-dynamic'`, which let an injected script element load from the service. The test found it, the directive was removed, and it now shows as blocked. See `evidence/public/bypass.json`.

Two developer tools use the ordinary connection of whoever runs them and carry nothing of a member's: `pnpm votes:recount`, which reads published votes and the chain, and the evidence scripts. A third, `scripts/megafuel.mjs`, is the owner's: it sets the sponsor's policy up from their own machine and names only public addresses.

## Repeat it

```bash
pnpm install && pnpm build
pnpm test:routing                 # any network
node tests/routing/bench.mjs      # needs a network that can reach Nym gateways; makes one demo group and one claim
node tests/routing/cold-starts.mjs measure 15 part.json   # the same network; reads only
```
