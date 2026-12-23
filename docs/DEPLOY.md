# Deployment

Testnet only. Nothing here deploys to mainnet.

## Your own service, guided

One command sets up a service of your own. You need Node 22, pnpm, a free Cloudflare account and a Vercel account.

```bash
git clone https://github.com/ometere123/sesame && cd sesame && pnpm install
pnpm --filter @saesame/api exec wrangler login
pnpm selfhost --name harbour --web https://harbour-access.vercel.app --dry-run
pnpm selfhost --name harbour --web https://harbour-access.vercel.app
```

It checks what is needed, creates a database, a private bucket, two queues and the Worker, makes the secrets, and ends with a list of what is left for you: testnet BNB for the paying account, and two Vercel projects. For those it writes `.selfhost/harbour/relay.env` and `web.env`, which hold public values only. Run it again after each step, once with `--relay https://<relay project>.vercel.app`, until it says `Done`.

- **Safe to repeat.** What exists is kept. A secret that exists is never replaced.
- **Stays with its own things.** It touches only `<name>-api`, `-db`, `-content` and `-jobs`, and stops if one of them exists that it did not make.
- **Secrets are not shown.** They go to wrangler through a pipe. Your access key as the owner is in `.selfhost/<name>/owner-access-key.txt`, readable by you alone. Move it to a password manager and delete the file.
- **No transaction is sent.** The contracts on BNB testnet are shared. A group belongs to the key that signs for it, and your service has its own.
- It uses three of the five timers a free Cloudflare account has. If the account has none left, `wrangler deploy` says so and nothing else is lost.
- `--budget 0.2` changes how much tBNB the paying account may ever spend. The default is 0.1.

`pnpm test:selfhost` runs it against a pretend account and gives its settings to the real wrangler offline. It has not been run against a new Cloudflare account.

To remove it: delete the Worker, the queues, the bucket and the database of that name, then the two Vercel projects.

The rest of this page is how the hosted service was set up by hand.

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

### More relayer keys

One key can have 16 transactions waiting. For more, add up to three keys. Each needs its own testnet BNB:

```bash
node scripts/provision-relayer.mjs --dry-run
node scripts/provision-relayer.mjs        # makes the key inside the Worker's secrets, prints only its address
```

Commit `relay/src/relayers.json`, deploy every relay, then fund the address. Until a relay lists a key, it refuses that key's calls and the other keys do the work.

### The Telegram bot (optional)

1. Make a bot with [@BotFather](https://t.me/BotFather). Leave it allowed to join groups.
2. Store its token with `pnpm exec wrangler secret put TELEGRAM_BOT_TOKEN` in `apps/api`.
3. Apply the migrations, set `TELEGRAM_DOOR` to `on` in `apps/api/wrangler.jsonc` and deploy the Worker.
4. Sign in to the organiser pages as the owner and press **Start listening** in the Telegram panel. It registers the webhook with a secret that follows from the token, so there is nothing else to store.

After a new token, press it again. To switch the feature off, set `TELEGRAM_DOOR` to `off` and deploy. Members and groups are not affected.

### Joining with a BNB wallet (optional)

Off until `WALLET_JOINING` is `on` in `apps/api/wrangler.jsonc`. Organisers then find it on the page of each group.

## Nym relays (Vercel)

`relay/` is a small Node function that holds a Nym tunnel. The Worker's chain calls go through it. Two in different regions keep working when one is down:

| Project | Root directory | Build variable |
| --- | --- | --- |
| saesame-relay | `relay` | none (`iad1`) |
| saesame-relay-2 | `relay` | `RELAY_REGION=dub1` |

Both are built from the same commit, so they accept the same token and the same relayer keys. `node scripts/provision-relay.mjs` makes a new token. After deploying a second relay, check it and add it:

```bash
node scripts/relays.mjs --add https://saesame-relay-2.vercel.app
node scripts/relays.mjs                    # checks every configured relay
```

The script adds an address only if it answers as this relay, for these contracts and keys, with a working tunnel. The Worker sends its token there, so never add one by hand before the project is yours.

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

## A gas sponsor (optional)

1. `NODEREAL_API_KEY=… node --import tsx scripts/megafuel.mjs` shows the policy; with `--apply` it is created. It names the relayer keys in `relay/src/relayers.json`, so do this after adding a second key, or add that address to the policy on NodeReal's page.
2. Send testnet BNB from the funding address it prints to NodeReal's receiver.
3. `node --import tsx scripts/megafuel.mjs --check` must say yes for our relayer and no for a stranger.
4. Deploy the relays first: older ones refuse the new calls, and the relayer then pays itself. Then set `GAS_SPONSOR` to `megafuel` in `wrangler.jsonc` and deploy the Worker.

To stop, remove `GAS_SPONSOR` and deploy. What is on its way is finished by the relayer.

## A release, in order

1. Secrets that are new. 2. Second relayer key, if wanted, and its testnet BNB. 3. `wrangler d1 migrations list saesame-db --remote`, then `apply`. 4. The Worker. 5. The relays. 6. The two applications. 7. The SDK. 8. **Start listening** for Telegram. The Worker goes before the applications, because the new pages call routes the old one does not have; the old pages work with the new Worker.

## Going back

| Part | How | Mind |
| --- | --- | --- |
| Applications, relays | Promote the previous deployment in Vercel | The previous pages work with the new Worker |
| Worker | `wrangler rollback <version id>` | First wait until `/v1/health` reports `relayer=idle open=0`. The previous version sends one claim per group at a time and knows one key; it would leave a second key's transactions unfinished |
| Database | Leave it | Migrations only add. The previous Worker ignores what is new. Restoring an earlier state would forget used invitations, spent passes and sent transactions |
| Telegram | Set `TELEGRAM_DOOR` to `off`, deploy | People stay in their chats and nobody is removed |
| Joining with a wallet | Set `WALLET_JOINING` to `off`, deploy | Rules wait, members stay |
| SDK | `npm deprecate @saesame/sdk@0.5.0 "Use 0.4.1"` | A published version cannot be replaced |

The previous Worker does not know roles, end dates or approved sites. Groups that use them keep working for members, but only the owner's token opens the console, and memberships do not end until the new Worker is back.

## After deploying

```bash
curl https://<worker>/v1/health          # chain "ok", jobs recorded
pnpm test:routing                        # bypass attempts against the deployed applications
gh workflow run e2e-live                 # full journeys through the real mixnet
```
