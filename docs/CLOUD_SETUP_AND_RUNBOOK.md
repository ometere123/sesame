# Saesame cloud setup and Claude Code runbook
**Recommended stack:** Claude Code cloud development VM + private GitHub repository + Vercel web app + Cloudflare Workers + Hono, D1, R2, Queues and Cron + BSC Testnet + Nym browser mixnet. This is a configuration **plan**, not evidence accounts/services were created.

## A. Accounts and credentials
1. **Claude Code:** Sign into [Claude Code on the web](https://claude.ai/code). Verify access to cloud sessions and organization policy; connect GitHub through the official GitHub App/onboarding.
2. **GitHub:** Create `saesame` repository, private until publication; enable 2FA, PR reviews/protection, secret scanning if your plan supports it, GitHub Actions and dependency alerts.
3. **Vercel:** Create one project pointing to `apps/web` with Preview and Production environments; create a second separate Vercel project for the external SDK consumer. Use custom domain later. Turn off auto-deploy of mainnet paths.
4. **Cloudflare:** Sign in, check account usage and free Cron slots. Create Worker API, D1, private R2, queue and dead-letter queue after owner-approved plan. Use provider secret bindings, not pasted keys. Supabase and cron-job.org only if primary service cannot fit; Render backend only on explicit migration approval. Vercel is the sole frontend host, including SDK demo. Nym failure blocks protected requests; there is no alternative transport.
5. **BNB Chain:** Owner reports test-only deployer key configured; fund and verify the **test-only wallet** on BSC Testnet (chainId **97**) and claim tBNB from the [faucet](https://www.bnbchain.org/en/testnet-faucet). Never share seed phrase, wallet key, or private signing material with Claude.
6. **Nym:** Confirm supported browser and Node SDK path, target exit policy, topology API and gateway WebSockets from testing environment. The Nym client initiates inside **the holder's browser**, not the Claude VM. Nym's topology and entry-gateway traffic are expected to be clearnet bootstrap exceptions.
7. **Optional:** RPC provider if public RPC is rate limited, uptime monitor and evidence storage (encrypted). Avoid analytics SDKs and social sign-in on holder routes unless documented.

## B. Cloud developer environment
In Claude Code's cloud environment UI, define the setup script and network policy. Cloud VM is ephemeral and not your production web host. Use Node 24 (Nym Node 22+), Corepack/pnpm, Git, Foundry and Chromium/Playwright when available; check installed tools first. Keep `main` protected. Cloud networking defaults can limit external domains and dynamic Nym WebSocket gateways: test availability; if blocked, perform real mixnet proof in a separately provisioned CI environment/browser. Do **not** claim tests passed without a real tunnel.

Example cloud setup shell (run inside repository **after reviewing**):
```bash
set -euo pipefail
node --version
git --version
corepack enable
corepack pnpm --version || true
if command -v forge >/dev/null 2>&1; then forge --version; else echo 'Install Foundry using the reviewed official instructions in this environment'; fi
if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; fi
if [ -f package.json ]; then pnpm run typecheck --if-present; fi
```

Foundry installation: consult https://book.getfoundry.sh/getting-started/installation; inspect and approve binary installer as required by your cloud permissions. Do not run unreviewed `curl | bash` in an agent with broad secrets.

## C. First cloud session
Open `https://claude.ai/code`, select the repo and create a session. Paste the attached `CLAUDE_CODE_MASTER_PROMPT.xml`, after adding `SAESAME_FINAL_PRD.md` to `docs/PRD.md` in the repo. Choose plan mode for security-critical decisions. Verify exact Nym and proof SDK compatibility before coding complex parts.

CLI alternative after signing into claude.ai in local shell:
```bash
claude auth login
claude --cloud 'Read docs/PRD.md and CLAUDE.md. Execute preflight only: verify Nym mix-fetch and BNB testnet eth_call, inspect chosen proof SDK compatibility, produce docs/PREFLIGHT.md. Do not deploy or invent test results.'
```
Claude Code's cloud sessions are available only with supported claude.ai authentication and GitHub/cloud session access; cloud environment/network capabilities are account and policy dependent. Docs: https://code.claude.com/docs/en/claude-code-on-the-web

## D. Recommended repository bootstrap
```bash
mkdir saesame && cd saesame
git init
mkdir -p docs apps/web apps/api packages/{nym-transport,proofs,sdk,contracts,types} tests/{e2e,security,routing} .github/workflows .claude
cp /path/to/SAESAME_FINAL_PRD.md docs/PRD.md
printf '24\n' > .nvmrc
printf '.env\n.env.*\n!.env.example\n.dev.vars\n.dev.vars.*\nnode_modules/\n.next/\ndist/\ncoverage/\nartifacts/private/\n' > .gitignore
```
If using browser-only Claude Code, ask Claude to create these folders on the linked repository. The initial PR should contain typechecked scaffolding, tests and documentation before chain deployment.

## E. Environment matrix
| Variable | Where | Value type |
|---|---|---|
| `NEXT_PUBLIC_CHAIN_ID` | Vercel web | `97` |
| `NEXT_PUBLIC_BSC_RPC_URL` | Vercel web | public RPC target; must route via Nym for protected reads |
| `NEXT_PUBLIC_GATE_REGISTRY` | Vercel web | deployed BSC testnet address |
| `NEXT_PUBLIC_API_BASE_URL` | Vercel web | Cloudflare Worker HTTPS URL |
| `NEXT_PUBLIC_PRIVACY_MODE` | Vercel web | `strict` |
| `BSC_TESTNET_RPC_URL` | Worker API/CI | testnet RPC; may be secret for private tier |
| `DB` | Worker binding | D1 database, never browser credentials |
| `ISSUER_SIGNING_KEY` | Worker API | secret, test issuer only |
| `CAPABILITY_SIGNING_PRIVATE_KEY` | Worker API | secret, separate key |
| `CAPABILITY_VERIFY_PUBLIC_KEY` | web/API | public |
| `ADMIN_AUTH_SECRET` | Worker API | secret |
| `TELEGRAM_BOT_TOKEN` | Worker API | secret, optional; without it, or while `TELEGRAM_DOOR` is not `on`, there is no Telegram door |
| `APP_ALLOWED_ORIGINS` | Worker API | exact app origins |
| `NYM_EXIT_PREFERENCE` | client/test | optional, validate target exit |
| `ROUTING_REPORT_ENABLED` | test only | true for consenting test runs |
| `DEPLOYER_PRIVATE_KEY` | owner-configured secure environment | reference by reviewed testnet signing process only; never display |

Build SDK uses the versions pinned by lockfile after real compatibility tests. Nym mix-fetch setup is documented at https://nym.com/docs/developers ; do not assume browser tunnel operates inside server-side code.

## F. Test commands expected after repo implementation
```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm contracts:test
pnpm test:e2e
pnpm test:routing
pnpm build
```
These are **target commands**; they are not guaranteed to work until the scripts are implemented. Route tests require real browser/network integration and may need a dedicated runner not accessible from Claude Cloud.

## G. Technical go/no-go checkpoints
- **Preflight:** Real mixFetch `eth_call`, source-IP comparison and one protected API request; proof SDK can verify generated proof under BSC-compatible verifier.
- **Week MVP:** Issuer root anchored on testnet, valid member accepted, revoked rejected, replay rejected, fail-closed Nym path, three actual flow comparisons.
- **Submission:** GitHub, deployed website, X intro, demo video, signed evidence manifest, route inventory and limitation page. Publish contract address and tx hashes only after verified.
- **Security:** No raw user secrets in git, logs, CDN, backend, cloud VM; no unconsented personal data; no mainnet deployment without explicit owner approval.

## H. References
- Hackathon: https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon
- Nym routing report: https://nym.com/docs/developers/routing-report
- Nym exit model: https://nym.com/docs/developers/exit-security
- Nym developer SDK: https://nym.com/docs/developers
- BSC testnet: https://docs.bnbchain.org/bnb-smart-chain/developers/wallet-configuration/
- Claude Code cloud: https://code.claude.com/docs/en/claude-code-on-the-web
- Claude Code environment settings: https://code.claude.com/docs/en/settings

## I. Review-driven additions (mandatory)
- Deploy the pinned proof verifier, registry and ActionGate on chain 97 after preflight and owner approval. Configure separate low-balance test-only relayer service account with gas budget. Claude generates signing material securely and provisions directly in provider secret manager; no disclosure or logs. Record contract and artifact hashes.
- Configure distinct public shell, protected API and independent SDK consumer origins; strict CSP allowed tunnel hosts only for protected traffic; no direct protected API origin. Test actual headers and resource rendering.
- Store identical canonical epoch snapshot files/manifest on issuer API; cap response, verify BNB root in holder. Set no-store on private content and protected responses. No individualized witness endpoints.
- Package and install SDK via tarball in different repo, deploy a separate Vercel project/origin. Invite independent reviewer, log actual reproduction. No need to buy a domain or publish npm until validated.
- Use a dedicated consented browser runner for real Nym paths and direct synthetic baseline. Implement evidence collection/verification, disable telemetry and redact private IP, tokens, proof witnesses and real identities prior to publishing.
- Additional public env NEXT_PUBLIC_ACTION_GATE and server env ACTION_GATE_ADDRESS. Worker-only RELAYER_PRIVATE_KEY and RELAYER_MAX_GAS_BUDGET_WEI placeholders; verify chain 97, gas cap, actual balance and receipt reconciliation.

## I.1. Provider access and service keys
Owner reports Cloudflare and other integrations authorized, and DEPLOYER_PRIVATE_KEY already configured as a secure environment value. Verify actual account/scopes, key presence without showing it, chain 97 and public balance. Do not ask for raw credentials. Owner funds deployer; use the existing key by reference in approved testnet signing scripts, no value disclosure or copying. Claude generates four Worker Secrets: RELAYER_PRIVATE_KEY (testnet-only wallet), ISSUER_SIGNING_KEY (pinned implementation format), CAPABILITY_SIGNING_PRIVATE_KEY (separate signing key), ADMIN_AUTH_SECRET (at least 32 CSPRNG bytes). Provision directly using authorized secret-manager input, never shell traces, stdout, args, .env or Git. Inspect names only before generation; preserve existing secrets and do not rotate unexpectedly. If secure provisioning fails, request secure owner input rather than exposing values. Report public relayer address for tBNB funding. Owner confirms transaction scope/gas cap and any paid changes.
 
## J. Cloudflare implementation runbook
- Owner records Cloudflare account ID, plan, available Cron slots, approved account scope, project names and binding IDs (not tokens). Claude prepares the Worker configuration, binding types and deployment plan with Hono; follow current Cloudflare coding-agent/CLI docs, validate pinned tooling and target environment before provisioning. Owner reports platform access already authorized; verify actual account and permissions. Provision only confirmed named free-tier resources; request missing scopes, destructive changes, spend or testnet transaction approval where not yet given.
- Suggested resource names: saesame-api, saesame-db, saesame-content (private), saesame-jobs, saesame-jobs-dlq. Bind as DB, CONTENT, JOBS, JOBS_DLQ. Use separate staging and production resources or explicit pilot isolation. Do not turn on a public R2 bucket or public presigned URL for protected content.
- Keep Vercel project roots apps/web and the separate SDK consumer repo. Vercel is the only frontend host. Set exact public app/API origins; protected paths must use real SDK Nym transport. Test Cloudflare edge challenges and CORS using real exits. Do not introduce a Vercel server proxy for holder protected traffic.
- BSC chain 97: deploy audited/pinned compatible verifier, GateRegistry and ActionGate, record addresses and bytecode/artifact hashes. Verify via eth_call against authoritative current finalized root and exact expected public inputs; reject reverts, stale/mismatched or untrusted responses. Proof generation remains browser-local. BNB RPC provider learns public proof inputs and service metadata; do not claim fully anonymous infrastructure. Relayer uses restricted testnet signer and gas cap.
- D1: prepare versioned SQLite migrations; unique replay/redemption indexes; primary-consistent reads and atomic conditional claims; no raw user data in logs. Queue messages carry opaque operation IDs, not proofs. Persist durable outbox, lease work, handle duplicate delivery, reconcile tx nonce/hash before retry, and retain bounded restricted pending proof material only as required.
- Cron triggers UTC: */1 * * * * reconciliation; */5 * * * * snapshot/health; 0 * * * * cleanup. Check all account slots. If full, configure cron-job.org HTTPS POST with header Authorization Bearer secret for the approved internal job route. One scheduler per job. Enforce header auth, fixed job allowlist, idempotent windows/leases and bounded batches. Scheduler cannot bypass CPU or supply authorization roots.
- R2 fallback: private Supabase Storage only. Copy versioned objects and manifests, verify content digests/sizes, test unauthorized reads, and switch object-driver after approval. Worker downloads server-side and serves via strict Nym with no direct URLs, signed client links, redirects or private caching. DB and object migration independently controlled.
- D1 limits: if exceeded, freeze writes and reconcile pending operations, export protected snapshot, verify counts/digests/unique keys/chain state, migrate to Supabase PostgreSQL adapter, run identical race/replay tests, cut over once; never automatic dual-write or failover. Keep service-role credential server-only; no direct client access.
- Workers Free: plan for 10 ms CPU/HTTP and Cron, 128 MiB memory; measure deployed p50/p95 CPU and error frequency; network waiting excluded. If incompatible, report blocker; owner decides paid Worker or Render backend migration. Neither Nym nor Vercel may be substituted.
- Capture structured, minimized metrics without raw requests, proof bytes, tokens or per-holder IPs; review provider logs/traces before activation. No private response caching. Record routing evidence only from consented synthetic users.
- Deployment acceptance: Worker live at confirmed HTTPS hostname, Vercel frontend and independent SDK app live, BSC verified transactions, Nym F1–F6, D1 race/queue recovery, no direct fallback. No evidence fabricated.
- References: https://developers.cloudflare.com/workers/platform/limits/ ; https://developers.cloudflare.com/d1/sql-api/sql-statements/ ; https://developers.cloudflare.com/queues/platform/limits/ ; https://developers.cloudflare.com/cf/agents/index.md ; https://cron-job.org/ ; https://supabase.com/docs ; https://vercel.com/docs

## K. Additional environment configuration
| Name | Where | Purpose |
| --- | --- | --- |
| DB / CONTENT / JOBS / JOBS_DLQ | Cloudflare bindings | D1, private R2, queues |
| DB_DRIVER=d1 | Worker variable | only change after verified database migration |
| OBJECT_DRIVER=r2 | Worker variable | only change after verified object migration |
| SUPABASE_STORAGE_BUCKET | Worker | private fallback bucket name |
| SCHEDULER_DRIVER=cloudflare | Worker variable | external only if slots full |
| SCHEDULER_AUTH_TOKEN | Worker secret | external jobs only |
| SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY | Worker | database or private storage fallback only, key secret |
| GATE_REGISTRY_ADDRESS / SEMAPHORE_VERIFIER_ADDRESS / ACTION_GATE_ADDRESS | Worker | verified BSC testnet |
| RELAYER_PRIVATE_KEY | Worker secret | separately funded test-only wallet |
| RELAYER_MAX_GAS_BUDGET_WEI | Worker | owner-approved cap |

## L. Launch verification
GateRegistry root receipt, ActionGate redemption receipt, duplicate and stale-root rejection, same nullifier across root changes, Nym snapshot and real content, Nym redemption status, separate hosted SDK, F1–F6 full inventory, >=3 real direct/mix latency comparisons and independently reproducible evidence. A partial prototype is incomplete and must be labeled.
