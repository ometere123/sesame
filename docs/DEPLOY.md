# Deployment

Testnet only. Nothing here deploys to mainnet.

## Contracts

```bash
pnpm contracts:test
# With DEPLOYER_PRIVATE_KEY already in the environment:
npx tsx scripts/testnet.ts deploy
npx tsx scripts/testnet.ts fund <relayer address> <tBNB>
```

The script refuses any chain but 97, keeps a spending ceiling and records addresses, code hashes and receipts in `deployments/bsc-testnet.json`. Existing verified deployments are reused.

## Gate service (Cloudflare)

1. Create a D1 database `saesame-db`, a private R2 bucket `saesame-content`, queues `saesame-jobs` and `saesame-jobs-dlq`. Put the database id in `apps/api/wrangler.jsonc`.
2. Apply migrations: `cd apps/api && pnpm exec wrangler d1 migrations apply saesame-db --remote`.
3. Set the variables in `wrangler.jsonc` to your contract addresses, code hashes and origins.
4. Create the secrets. `scripts/provision-secrets.ts` generates and uploads them without printing them; it does not replace existing ones.
5. `pnpm exec wrangler deploy`.
6. Fund the relayer address shown by `/v1/health` with testnet BNB.

### Scheduled jobs

Cloudflare's five cron triggers on this account belong to other projects, so an external scheduler calls the same job runner: HTTPS `POST /v1/internal/jobs/reconcile` (every minute), `sync` (every five) and `cleanup` (hourly), with `Authorization: Bearer <SCHEDULER_AUTH_TOKEN>` as a header. Never put the token in the URL. Runs are leased and idempotent.

### Choosing your own administration token

The service stores only the SHA-256 of the token. To set one that only you know:

```bash
read -rs TOKEN && printf %s "$TOKEN" | sha256sum | cut -d' ' -f1 | (cd apps/api && pnpm exec wrangler secret put ADMIN_AUTH_SECRET)
```

Use a long random token (at least 32 bytes). `read -rs` keeps it out of shell history.

## Applications (Vercel)

Two projects:

| Project | Source | Root directory | Notes |
| --- | --- | --- | --- |
| saesame | this repository | `apps/web` | Next.js; public values are in `apps/web/src/lib/deployment.ts` |
| saesame-consumer | [`saesame-field-library`](https://github.com/ometere123/saesame-field-library) | repository root | Field Library, Vite; its policy is in `vercel.json` |

Field Library is maintained here, in `examples/external-host`, and published to its own repository. To release a change, export into a clone of that repository, check it, commit and push, then deploy that commit:

```bash
node scripts/export-consumer.mjs ../saesame-field-library
cd ../saesame-field-library && npm install && npm run build
```

**Pushing does not deploy.** Both projects set `git.deploymentEnabled: false`, because the account's daily deployment limit is shared with other projects. Check the change locally first, then deploy only what needs to go live.

```bash
pnpm build && pnpm --filter @saesame/web exec next start -p 3000
```

To deploy, use **Create Deployment** in the Vercel dashboard with the `main` commit you want, or `vercel deploy --prod` from a checkout linked to the project. The live journeys and `pnpm test:routing` run against the deployed sites, so deploy before running them.

## After deploying

```bash
curl https://<worker>/v1/health          # chain "ok", jobs recorded
pnpm test:routing                        # bypass attempts against the deployed applications
gh workflow run e2e-live                 # full journeys through the real mixnet
```
