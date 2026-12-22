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
| Field Library | https://saesame-consumer.vercel.app (maintained in `examples/external-host`; published to https://github.com/ometere123/saesame-field-library with `node scripts/export-consumer.mjs <clone>`) |
| SDK | `@saesame/sdk@0.3.0` on npm (`scripts/release-sdk.mjs`); login protocol 2 |
| Gate service | https://saesame-api.delealufejoel.workers.dev |
| Contracts | `deployments/bsc-testnet.json` |
| D1 migrations applied | up to `0003_security.sql` |
| Worker version | `f8ac580e-fa95-444e-bf36-e0b401f380fb` |
| Vercel production | app `dpl_HpCxD6jDWmNwcuXy6omaiAAFRvuS` (`dd69006`); Field Library `dpl_6EkCft1CkwkaUEepBxNu8EcrXkcE`, built from `saesame-field-library` `25a78f1` |
| Live journeys | `e2e-live` run 51024802515 on `1efb5dd`; reviewer pass `e2e-library` run 51026479726 on `0f588c3`; routing run 51026104424 on `f3a3818` |

## Check the state

```bash
curl -s https://saesame-api.delealufejoel.workers.dev/v1/health
pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm contracts:test && pnpm test:library
pnpm exec tsx scripts/verify-bnb-live.ts
pnpm test:external-sdk --registry && pnpm test:routing && pnpm evidence:verify
```

## Open

See [REPORT.md](REPORT.md).
