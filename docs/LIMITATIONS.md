# Limitations

## Privacy

- Anonymity is only as large as the group. Demo gates have 20 members, 19 of them fictional.
- The issuer knows which commitment belongs to whom. Redemption times are public on chain.
- Loading the site, the circuit files, the Nym topology lookup and the gateway connection are ordinary connections that reveal the visitor's address to those hosts.
- The page policy does not cover navigation, DNS or WebSockets (Nym gateways have no fixed names). Browser extensions are outside the page's control.
- "Once per credential" is not "once per person".
- Redemption receipts are sealed under the credential secret (HKDF, AES-256-GCM). They are readable to page code while the credential is unlocked, and the guided demo keeps its throwaway secrets in `sessionStorage` for the life of the tab.

## Reliability and performance

- A Nym tunnel can be built through a gateway that then carries nothing; automated runs hit this several times. Each new tunnel is checked with one request, and a dead one is closed with a request to reload. The check cannot prevent a gateway failing later.
- A round trip through the mixnet takes about one to two seconds at the median, several at the tail; a cold tunnel takes about eight to ten.
- Some Worker requests use more than the 10 ms of CPU that the Cloudflare Workers Free plan allows per invocation (verification: median 8 ms, maximum 57 ms; see `evidence/public/worker-cpu.json`). No request failed, but the account's plan was not verified and Free is not claimed to be sufficient.
- The relayer has a fixed testnet gas budget. When it is spent, new gates, updates and redemptions are refused.

## Scope

- BNB testnet only. No independent audit of the contracts or the service.
- No third party has integrated the SDK yet; the separate consumer application is first-party.
- Groups are limited to 1,024 members.
- Only the two published applications are allowed origins on the hosted pilot.
- One issuer key and one administration token per deployment; no roles or multi-tenancy.
- The frontend host is trusted to serve the code you run.

## Differences from the plan

| Plan | Built |
| --- | --- |
| Node 24 | Node 22 |
| Cloudflare Cron Triggers | cron-job.org, because the account's triggers belong to other projects |
| Supabase and Render fallbacks | Not built; D1 and R2 were sufficient |
| `packages/storage` adapter layer | Storage is used directly in `apps/api` |
| Issuer signs each enrolment commitment | The issuer's key signs gate operations on chain |
