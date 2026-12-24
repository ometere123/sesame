# Checkpoint

Where to resume. Updated 2026-12-24.

## Working rules

- `claude/saesame-next-17980375685564` (pull request 1) is what is deployed until it is merged into `main` with a normal merge commit. Never squash or rebase: evidence names commits. Author and committer `PAPITO <45469370+ometere123@users.noreply.github.com>`, no co-author trailers, no force-push.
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
| Nym relays | https://saesame-relay.vercel.app, https://saesame-relay-2.vercel.app |
| Contracts | `deployments/bsc-testnet.json` |

## Next

1. A real vote over Nym: a group with a question, answers from its members, the count after it closes, `pnpm votes:recount`.
2. Merge pull request 1, publish SDK 0.5.0 with the `publish-sdk` workflow (it runs from `main` only), move the examples and Field Library to it.
3. MegaFuel, the Telegram door and wallet joining, each switched on only after a real test. Steps and how to go back are in `docs/DEPLOY.md`.

## Check the state

```bash
curl -s https://saesame-api.delealufejoel.workers.dev/v1/health
pnpm build && pnpm lint && pnpm typecheck && pnpm test:report && pnpm contracts:test && pnpm test:external-sdk
pnpm test:web && pnpm test:console && pnpm test:library && pnpm test:preload && pnpm test:quickstart && pnpm test:selfhost && pnpm test:evidence
pnpm exec tsx scripts/verify-bnb-live.ts && pnpm evidence:verify
```

## Open

See [REPORT.md](REPORT.md).
