---
title: Example applications
group: Cookbook
order: 23
summary: Running applications and type-checked scripts you can start from.
---
## Deployed

| Application | What it shows | Source |
| --- | --- | --- |
| [saesame-consumer.vercel.app](https://saesame-consumer.vercel.app) | A separate site with its own origin and server, using only the SDK from npm | [`saesame-field-library`](https://github.com/ometere123/saesame-field-library) |
| [saesame.vercel.app](https://saesame.vercel.app) | Holder, issuer and guided demo in Next.js | `apps/web` |

The consumer is Field Library, a small members' library. A visitor gets a library card (a private practice membership), unlocks a shelf of publications that only the service holds, has the grant verified by the application's own server (`api/desk.ts`), and reserves the one place at a fictional event, which the ActionGate contract on BNB testnet enforces. A second reservation, a stranger, a withdrawn card, a direct request and a missing tunnel are all refused. It keeps one tunnel and one client across its pages, restores a card from an encrypted file, and accepts reviewer links. It was written by the Saesame authors as a reference integration; it is not third-party adoption.

The consumer imports nothing from the monorepo. It installs [`@saesame/sdk`](https://www.npmjs.com/package/@saesame/sdk) from npm, hosts its own circuit files and sets its own [policy](/developers/csp-and-cors).

## Run the consumer yourself

```bash
git clone https://github.com/ometere123/saesame-field-library && cd saesame-field-library
npm install
npm run build
```

That repository is generated from `examples/external-host` in the Saesame repository, so there is one maintained copy.

To use your own origin, add it to a gate's audiences and to the service's `APP_ALLOWED_ORIGINS`, which means running your own service.

## Scripts

| File | Task |
| --- | --- |
| `examples/holder-login.ts` | Sign a holder in and read a document |
| `examples/react-gate.tsx` | The same, as a React hook and component |
| `examples/redeem-ticket.ts` | Redeem once and recover after a closed tab |
| `examples/issuer-admin.ts` | Invite, publish and revoke |
| `examples/verify-grant.ts` | Accept a grant on your own server |
| `examples/audit-gate.ts` | Check a gate against the chain without trusting the service |
| `examples/check-ticket.ts` | Confirm a redemption ticket from chain data |

All are compiled by `pnpm typecheck`.
