# Saesame | Owner setup and Claude Code handoff
This is the checklist for the account owner. You do not need to write application code before Claude starts. Everything in the pack is a design or template; no live resources have been created or verified.

## 1. Owner-reported completion and remaining tasks
Owner reports Cloudflare and other provider authorizations are granted and DEPLOYER_PRIVATE_KEY is already in the secure environment. Claude verifies actual access rather than asking the owner to recreate working integrations. Owner still funds the deployer with tBNB and confirms the testnet gas/transaction cap. Claude generates and provisions all four Worker secrets, then reports the public relayer address for funding. Leave unknown public setup values pending; Claude can discover nonsecret project IDs through authorized integrations.

## Account checklist (verify existing, do not repeat unnecessarily)
| Task | Where | What to record for Claude |
| --- | --- | --- |
| Create private saesame repo, enable 2FA, connect Claude Code GitHub integration | https://github.com and https://claude.ai/code | repository URL and branch |
| Sign into Vercel, authorize GitHub integration | https://vercel.com | team/project name if created, no token |
| Sign into Cloudflare, verify account and Workers plan | https://dash.cloudflare.com | public account ID, plan, number of available Cron slots |
| Inspect existing Cron Triggers and quotas | Cloudflare dashboard | available slots; do not delete existing jobs |
| Fund existing test-only deployer; Claude creates relayer and issuer, owner funds relayer | https://www.bnbchain.org/en/testnet-faucet | public address(es), chain 97 and public explorer receipt when ready |
| Check Claude Code cloud network settings and account entitlement | Claude Code web environment | network policy / constraints stated without credentials |
| Fill OWNER_PUBLIC_SETUP.md | local text editor | nonsecret values; use PENDING rather than guesses |

Do not pay for a domain, Workers upgrade, RPC subscription, third-party service, or npm namespace before need is proven. Do not create an extra frontend provider or alternative Nym transport.

## 2. Resources you can create after Claude proposes configuration
Cloudflare: saesame-api Worker; saesame-db D1; saesame-content private R2; saesame-jobs queue and saesame-jobs-dlq. Confirm names/IDs, isolation, account limits and resources before deployment. If owner prefers, create them in dashboard personally after Claude writes deployment instructions. Configure Worker bindings DB, CONTENT, JOBS, JOBS_DLQ. Keep R2 public access disabled. Set three Cron triggers only if available: every minute, every five minutes, hourly, UTC. Claude prepares configuration for those schedules and the alternatives.
Vercel: once code exists link apps/web as saesame-web, and a second separate project for independent SDK test app. Both must remain on Vercel. Supply actual URLs to Claude for exact origin allowlist after deployments. No fallback hosting.
BNB: deploy pinned verifier, GateRegistry and ActionGate only after review, using the owner-configured environment-reference testnet signer. Provide verified contract addresses and transaction hashes, never the signing key.
Conditional only: cron-job.org account if Cron slots insufficient (use authenticated POST header); Supabase project if D1 or R2 limits justify controlled migration; Render account only if owner approves backend move. Never sign up for these just to complete the initial checklist.

## 3. Secret ownership (never attach raw keys)
| Secret | Where to configure | Needed when |
| --- | --- | --- |
| RELAYER_PRIVATE_KEY | Claude generates new testnet wallet; Cloudflare Worker Secrets | When relayer is ready |
| ISSUER_SIGNING_KEY | Claude generates and provisions Worker secret | Issuer signing implementation defines acceptable format |
| CAPABILITY_SIGNING_PRIVATE_KEY | Claude generates and provisions Worker secret | Capability implementation defines format |
| ADMIN_AUTH_SECRET | Claude generates at least 32 CSPRNG bytes and provisions Worker secret | Admin auth setup |
| BSC_TESTNET_RPC_URL | Cloudflare Worker secret if private endpoint | Before live RPC tests |
| SCHEDULER_AUTH_TOKEN | Worker secret + cron-job.org private header | Only external scheduler |
| SUPABASE_SERVICE_ROLE_KEY | Worker secret | Only controlled Supabase migration |
| Provider deployment tokens | Owner-approved scoped integration / isolated CI secret | If deploying from CI |
| DEPLOYER_PRIVATE_KEY | Already configured by owner in secure environment; only environment-reference signer | Approved chain 97 contract deployment |

Claude generates all four application keys after format preflight; use direct non-disclosing provider secret input, no command args, logs, files, repo or terminal output. Preserve existing secrets. If this cannot be performed securely, report blocker; no printing values. Report only public relayer funding address, public verification keys and status. Owner funds deployer and relayer, or approves capped testnet transfer. Never share a seed phrase, wallet key, Cloudflare API token, GitHub PAT, database connection password or actual .env in chat, repo, PDF, screen capture or handoff. Do not attach an exported database with real member information. Sample .env.example is safe only because values are blank/comments and no real secret. Public RPC target for browser must not contain a private API key.

## 4. Exactly which files to give Claude
Extract the ZIP. Commit CLAUDE.md at repository root, SAESAME_FINAL_PRD.md as docs/PRD.md, CLOUD_SETUP_AND_RUNBOOK.md as docs/CLOUD_SETUP_AND_RUNBOOK.md, OWNER_SETUP_AND_HANDOFF.md and the filled OWNER_PUBLIC_SETUP.md at root, SAESAME_REVIEW_DECISIONS.md under docs, and .env.example at root. Keep CLAUDE_CODE_MASTER_PROMPT.xml in docs or paste it into the first Claude session. Do not commit any real .env or .dev.vars. PDFs are human reference; Claude does not need duplicate PDFs if it has Markdown. If using Claude chat rather than repository upload, attach the Markdown PRD, runbook, CLAUDE.md, review decisions, owner setup checklist, filled public setup sheet and example config, then paste XML prompt; the GitHub-linked Claude Code cloud workflow is preferred.

## 5. First-session order for Claude
1. Read CLAUDE.md, docs/PRD.md, runbook and owner public sheet; report missing nonsecret IDs, owners and unresolved compatibility.
2. Create docs/PREFLIGHT.md and executable preflight plan; pin Nym/Semaphore/Next/Hono dependencies after checking documented APIs. Verify real browser Nym requests to deployed Worker, BSC verifier eth_call valid/invalid/stale proof, CPU/memory, transaction signing and D1 race tests. Deployment requires approval; preflight can be split into local then real cloud stage.
3. Implement only after preflight evidence or clearly identified blockers; never mock a protected route and call it working. No fallback for Nym or Vercel even if blocked.
4. Request approval for remote resource creation, deploy, paid changes or testnet transactions. Claude generates the four Worker secrets directly and uses the existing deployer environment variable by reference. Owner funds deployer/relayer and approves testnet scope and spend. Report actual commands, evidence, tests, remaining risks.
5. Before judging: deploy both Vercel applications; verified BSC root and ActionGate receipt; demonstrate F1–F6 Nym path, replay/revocation, no clearnet fallback, redacted routing report and independent SDK install.

## 6. No unnecessary setup
Do not install a local backend or PostgreSQL server merely for Claude Cloud. Claude writes code, tests, scripts, migrations, CI, Hono handlers, SDK and contracts. Owner has provided platform authorization and deployer secret environment configuration; Claude verifies access, generates Worker secrets and obtains only missing public metadata or funding approvals. Nym integration is implemented by Claude and tested in a real browser; a personal Nym VPN account or alternate VPN is not presumed necessary. Verify package requirements before buying anything.
