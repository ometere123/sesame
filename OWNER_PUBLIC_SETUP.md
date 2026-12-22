# Saesame | Public setup sheet

Public, non-secret values only. Never put tokens, private keys, seed phrases, passwords, personal IDs or real member data here.

- GitHub repo: https://github.com/ometere123/sesame (default branch `main`)
- Field Library repo (generated, default branch `main`): https://github.com/ometere123/saesame-field-library
- Primary frontend: https://saesame.vercel.app (Vercel project `saesame`)
- Field Library (independent SDK consumer): https://saesame-consumer.vercel.app (Vercel project `saesame-consumer`)
- Cloudflare account ID: ee6e81060aab737063fa178982e86d4f
- Cloudflare account plan: Workers Free (verified 2026-12-22: a deployment with a CPU limit is refused)
- Worker: saesame-api, https://saesame-api.delealufejoel.workers.dev
- D1: saesame-db, f3707a0e-1593-4e7d-b43a-3e6ac565b144
- R2 bucket (private): saesame-content
- Queues: saesame-jobs, saesame-jobs-dlq
- Database driver: d1; object driver: r2
- Scheduler: cron-job.org (jobs 9134593 reconcile, 9134594 sync, 9134595 cleanup); the account's five cron triggers belong to other projects
- Chain: BNB Smart Chain testnet, 97
- Public RPC: https://bsc-testnet-rpc.publicnode.com
- Deployer public address: 0xe7DDfC3244c1FE0a619a7a8B763d872B9154313b
- Relayer public address: 0x88e51B869c8cC219408cdC0E92C92178C0d94223
- Issuer address: 0xC27F0982e0F170412BCE0884D08012bf6b5a05F0
- Testnet spending ceiling: 0.45 tBNB
- GateRegistry: 0x74055543c6feb299eec7a2c9e730eddf72d7eba8
- SemaphoreVerifier: 0x00e1e9621b390e9c72262f83546c021af9eb525d
- ActionGate: 0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1
- Deployment receipts: deployments/bsc-testnet.json
- Allowed application origins: https://saesame.vercel.app, https://saesame-consumer.vercel.app
- npm publication: `@saesame/sdk@0.3.0` published (https://www.npmjs.com/package/@saesame/sdk). The `NPM_TOKEN` repository secret for the publish workflow is not set.
- Paid resources: none enabled

Privacy mode: strict. No frontend fallback. No Nym fallback. No mainnet deployment.

## Owner actions

1. Set your own administration token (command in `docs/DEPLOY.md`). The one used during the build is deleted.
2. For later SDK releases from GitHub, add an `NPM_TOKEN` repository secret (version 0.3.0 is already published).
3. Decide on Workers Paid (from US$5 a month) before judging: the account is on Free and some requests exceed its CPU figure.
4. Record the video, post the introduction and submit, following `docs/submission/`.
5. Just before judging, make reviewer passes and put a link in the private part of the submission form: `CLOUDFLARE_ACCOUNT_ID=ee6e81060aab737063fa178982e86d4f node scripts/judge-pass.mjs --count 5 --hours 720`. Do not post them publicly.
