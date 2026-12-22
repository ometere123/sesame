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

Before F1, the application and the consumer send one `GET /v1/health` through the new tunnel to check that it carries traffic. It holds no holder data. If nothing answers in 20 seconds, the tunnel is closed and the page asks for a reload.

The reference consumer also sends its grant to its own server (`/api/desk`) through the same transport, and leaves that path out of its `connect-src`. Practice sessions and issuer console calls use the same transport. After F6 the relayer's own connection to BNB testnet is an ordinary server connection: it reveals the service, not the holder.

## Outside the mixnet

| Connection | Goes to | Reveals |
| --- | --- | --- |
| Page, scripts, fonts | Vercel | Visitor address and page. Gate identifiers stay after the `#` and are not sent. |
| Proving circuit files | Vercel (same origin) | That someone loaded the circuit; identical for everyone |
| Nym topology lookup | Nym validator | Visitor address, and that they use Nym |
| Gateway WebSocket | A Nym entry gateway | Visitor address and traffic volume, not destination |
| Block explorer links | BscScan | An ordinary visit, only if clicked |
| DNS | Visitor's resolver | Names of the frontend and Nym hosts |

No analytics, third-party fonts or wallet connection are used.

## Source address

The benchmark asked an echo service what address it saw, directly and through Nym, from the same machine.

| Route | Address (masked) |
| --- | --- |
| Direct | 52.x.x.x |
| Through Nym | 85.x.x.x, listed by the Nym network as one of its nodes |

## Latency

30 trials per flow and route, alternating order, identical requests; time from send to last byte. No failures on either route. Milliseconds.

| Flow | Request | Direct median | Direct p95 | Nym median | Nym p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| F1 | `eth_call` | 67 | 84 | 871 | 1111 |
| F1 | `eth_getBlockByNumber` | 66 | 109 | 1519 | 2205 |
| F2 | policy | 235 | 669 | 1409 | 1831 |
| F2 | challenge | 290 | 315 | 1731 | 2187 |
| F3 | group download | 141 | 223 | 1376 | 1567 |
| F4 | proof verification | 394 | 702 | 2968 | 3264 |
| F5 | protected content | 257 | 317 | 1588 | 1833 |
| F6 | redemption status | 62 | 81 | 980 | 1202 |

Cold tunnel setup in this run: 6.6 s (up to 19 s in other runs). Local proof generation, not a network step: 370 ms median. Times through the mixnet differ a good deal from run to run with the gateway and exit chosen.

F6 submission is measured once per run, not 30 times, because each credential can redeem only once; the live journeys show it succeeding through Nym.

Source: `evidence/public/routing-benchmark.json`, commit `761dd5e`, [run](https://github.com/ometere123/sesame/actions/runs/50997600065) (second attempt: the first could not build a tunnel and sent nothing). Method and script: `tests/routing/bench.mjs`. The direct baseline is a test page with web security off; the application has no direct mode.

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

`pnpm test:routing` runs against the deployed application and consumer and injects direct requests from the page.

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
