# Checkpoint

Where to resume. Updated 2026-12-23.

## Working rules

- `main` is what is deployed. Work in progress is on `claude/saesame-next-17980375685564`, draft pull request 1. Author and committer `PAPITO <45469370+ometere123@users.noreply.github.com>`, no co-author trailers, no force-push.
- **Pushing does not deploy to Vercel.** Test on `localhost:3000`, then deploy deliberately (`docs/DEPLOY.md`). The account's daily deployment limit is shared.
- The workflows `routing`, `e2e-live` and `e2e-library` use the deployed service and cause testnet transactions. They start by hand only.
- BNB testnet (97) only, within the 0.45 tBNB ceiling.

## Live

| Part | Where |
| --- | --- |
| Application | https://saesame.vercel.app |
| Field Library | https://saesame-consumer.vercel.app (maintained in `examples/external-host`; published to https://github.com/ometere123/saesame-field-library with `node scripts/export-consumer.mjs <clone>`) |
| SDK | `@saesame/sdk@0.4.1` on npm; login protocol 2 |
| Gate service | https://saesame-api.delealufejoel.workers.dev |
| Nym relay | https://saesame-relay.vercel.app |
| Contracts | `deployments/bsc-testnet.json` |

## Waiting for release

In this order: secrets, relayer keys to fund, migrations after the last one applied up to `0009_websites.sql`, Worker, relays,
applications, SDK 0.5.0, Telegram webhook. Steps and how to go back are in `docs/DEPLOY.md`.

## Check the state

```bash
curl -s https://saesame-api.delealufejoel.workers.dev/v1/health
pnpm build && pnpm lint && pnpm typecheck && pnpm test:report && pnpm contracts:test && pnpm test:external-sdk
pnpm test:web && pnpm test:console && pnpm test:library && pnpm test:preload && pnpm test:quickstart && pnpm test:selfhost && pnpm test:evidence
pnpm exec tsx scripts/verify-bnb-live.ts && pnpm evidence:verify
```

## Open

See [REPORT.md](REPORT.md).
