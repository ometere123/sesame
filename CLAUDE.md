# Saesame - Claude Code development rules
Read `docs/PRD.md` and `docs/PREFLIGHT.md` before implementing changes.

Saesame is a Nym-native privacy credential access protocol on BNB Smart Chain testnet, not a generic token gate. Phase 0 must verify real Nym network transport and a supported anonymous-proof SDK. Do not fabricate test results or deployments.

Protected network flows (F1–F6: BNB RPC, policy/challenge, whole-group snapshot, proof verification, actual gated content, redemption submission/status) must go through a single strict `privacyFetch` adapter backed by Nym `mix-fetch`. Never fall back to clearnet or substitute another network. Any Nym failure blocks protected operation. Vercel is the only frontend host, including independent SDK app. Label static CDN, topology bootstrap, entry gateway, wallet extension and any other flows that are not protected.

Use tested off-the-shelf audited cryptography and documented public inputs, not custom crypto. Keep user secrets only in the browser. Do not persist raw proofs or stable session identity except bounded restricted pending redemption payload necessary for reconciliation; purge at final result or documented expiry; never log proofs. Gate membership root is anchored on BSC testnet chainId 97. Revocation changes epoch, and replay must fail atomically.

Repository checks must include lint, typecheck, unit tests, Foundry tests, E2E, strict-routing bypass test and three-flow latency measurements. Evidence must consist of real commands with reproducible output. Never represent a test as passing if it was skipped, mocked or blocked.

Do not inspect or request raw owner wallet keys, mainnet credentials or real identity records. Use the configured deployer key only via reviewed environment-reference testnet signer. Do not deploy to mainnet. Testnet transactions require separate human approval.

For any new feature: specify invariants, threats, event schemas, failure/recovery, tests and user-facing limitations. End work with actual commands run, concrete results and unfinished blockers. Do not turn this repository into a full wallet or identity authority.

## Submission gate
ActionGate is mandatory: a non-financial BSC testnet ticket, proof checks the exact current root, and stable scope excludes epoch/root/challenge so the same credential cannot redeem again after rotation. Bind ticket commitment and action; use capped isolated service relayer. Confirm/reconcile receipts. Use whole-group identical snapshot and build witness locally; no member/index lookup. Serve real protected content via Nym with epoch-checked authorization. Block direct resource navigation and subresources. The SDK must run from packed package in separately hosted consumer. External developer pilot is a stretch milestone; never fake adoption.

Publish reproducible F1–F6 inventory, direct/mix source-IP comparison with private IP redacted, bypass test, at least three measured real flows, scripts, sample counts and public evidence manifest. Separate baseline from app, mark detected vs blocked. Review docs/PRD.md and report all failed gates.


## Locked cloud execution
Cloudflare Workers/Hono primary; D1 authoritative, private R2, Queues and durable outbox, Cron for reconciliation/sync/cleanup. Vercel only, Nym only. Verify membership via BSC verifier eth_call with pinned finalized root, expected public signals and contract/chain checks; RPC failure closes access. ActionGate independently verifies and records redemption. Run deployed preflight and benchmark CPU/memory before full implementation. If Cron slots unavailable, owner may enable authenticated cron-job.org endpoint; use idempotent bounded job runner. Supabase PostgreSQL and private Supabase Storage only after controlled migration, no automatic failover. Render only for owner-approved backend migration. Never ask for provider credentials in chat; owner inserts secrets in provider UI or isolated CI. Read OWNER_SETUP_AND_HANDOFF.md.

## Owner ready handoff
Owner reports Cloudflare and other integrations authorized; DEPLOYER_PRIVATE_KEY is already a secure environment value. Verify access, chain 97 and public balance without secret output. Use deployer only by reference in reviewed testnet signer after scoped approval. Generate four Worker Secrets securely: RELAYER_PRIVATE_KEY (new testnet wallet), ISSUER_SIGNING_KEY (pinned issuer format), CAPABILITY_SIGNING_PRIVATE_KEY and ADMIN_AUTH_SECRET (at least 32 random bytes). Direct provider secret input only; no logging, command args, repo, frontend or .env. Do not overwrite existing keys. Report public relayer address for owner tBNB funding. Supabase private Storage fallback for R2 through server-side Worker stream, no direct or signed client URLs, verified controlled object migration independent of D1 migration.
