# Checkpoint

Where to resume. Updated 2026-12-22.

## Working rules

- Branch `main` only. Author and committer `PAPITO <45469370+ometere123@users.noreply.github.com>`, no co-author trailers, no force-push.
- **Pushing does not deploy to Vercel.** Test on `localhost:3000`, then deploy deliberately (`docs/DEPLOY.md`). The account's daily deployment limit is shared.
- BNB testnet (97) only, within the 0.45 tBNB ceiling.

## Live

| Part | Where |
| --- | --- |
| Application | https://saesame.vercel.app |
| Consumer | https://saesame-consumer.vercel.app (source `examples/external-host`; `scripts/export-consumer.mjs` writes it as its own repository) |
| SDK | `@saesame/sdk@0.2.0` on npm (`scripts/release-sdk.mjs`) |
| Gate service | https://saesame-api.delealufejoel.workers.dev |
| Contracts | `deployments/bsc-testnet.json` |

## Check the state

```bash
curl -s https://saesame-api.delealufejoel.workers.dev/v1/health
pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm contracts:test
pnpm test:external-sdk --registry && pnpm test:routing && pnpm evidence:verify
```

## Open

See [REPORT.md](REPORT.md).
