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
| SDK | `@saesame/sdk@0.3.0` on npm (`scripts/release-sdk.mjs`); login protocol 2 |
| Gate service | https://saesame-api.delealufejoel.workers.dev |
| Contracts | `deployments/bsc-testnet.json` |
| D1 migrations applied | up to `0003_security.sql` |
| Worker version | `40e467c4-fd2f-4b6f-abc3-c93ba178ad3c` (service code of `52cf747`) |
| Vercel production | app `dpl_CKRoPRKJzkzzLjQRDLK5rFtmg8fj` (`eee4a9a`), consumer `dpl_CDSrUQ8Z7k9kz95dV848c9t9CRP4` (`52cf747`) |
| Live journeys | run 50997480052 on `52cf747`; routing run 50997600065 on `761dd5e` |

## Check the state

```bash
curl -s https://saesame-api.delealufejoel.workers.dev/v1/health
pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm contracts:test
pnpm test:external-sdk --registry && pnpm test:routing && pnpm evidence:verify
```

## Open

See [REPORT.md](REPORT.md).
