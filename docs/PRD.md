# SAESAME
## Final engineering PRD | Private credential access for BNB Chain through Nym
**Version:** 2.0 review-hardened baseline  |  **Prepared:** 21 December 2026  |  **Track:** Nym, BNB Privacy Hackathon
**Status:** specification, NOT an implemented or audited application
**Tagline:** Prove access. Conceal the trail.

> Saesame is the official product name. It is **not** trademark, company-name or domain cleared; check existing uses before publication. This document is an independent synthesis of publicly observable builder methods; Jennycruzy, Emin Karagoz (Sub Rosa), Dappest and winsznx have not collaborated on, approved or endorsed it.

## 1. Executive decision
**Product:** A reusable, privacy-native BNB authorization SDK and reference dApp. A legitimate member proves membership without sending an identifying credential to the app, while sensitive policy, chain-RPC, status and verification requests are intentionally sent over Nym's mixnet with routing evidence. Administrators configure gates; eligible members access a gated app or redeem one action using an issuer-authorized membership root anchored to BNB testnet.

**Primary buyer:** Web3 communities, gated protocol operators, DAO dashboards, private research portals and membership SaaS providers that require **repeated** verification without collecting wallet histories. Buyer pays recurring platform/SDK fees; holders verify for free. Do not claim medical, statutory age or KYC compliance from an issuer-generated demo credential.

**First wedge:** A privacy-aware developer portal with two independent gated destinations. One issuer seeds 20 fictional members, then revokes one. A member signs in repeatedly, fetches an actual private resource and claims one non-transferable workshop practice ticket through a relayer. The host app uses the same published SDK in a separately built origin/repository. Verify current-root membership, one-use redemption across root changes, and all protected holder flows over Nym; at least three real flow classes have measured direct-vs-mix latency.

**Non-negotiable product differentiation:** Nym transport + *anonymous* authorization + BNB-root-backed eligibility + a reusable embed SDK + machine-generated routing evidence + sane recovery. A mere proxy or a credential checker does not qualify as Saesame.

**Go/no-go:** If our no-Nym baseline using cached W3C Bitstring Status Lists and local verification offers equivalent privacy for this application, then Nym's incremental value is insufficient. We must identify measurable additional network-risk reduction or pivot the product to more relevant cross-origin RPC/policy workloads.

## 2. Why now / problem / before-after
Today an app commonly asks members to connect a wallet or upload credentials, reads blockchain state through a public RPC, contacts issuer/status endpoints, and logs session identifiers. The verifier may build histories of who accessed which gate. Issuers or infrastructure providers may learn the verifier, time, network IP or query metadata. Credential cryptography does not automatically hide network traffic; mixnet routing does not automatically hide identifying payloads.

**Before:** User presents the same wallet or credential serial to app A and B; browser or SDK calls issuer endpoints/RPC directly; membership events are distinguishable; the app can follow identity from onboarding to subsequent usage.

**After:** Issuer enrolls a commitment to a secret held by the user; gate verifies an authenticated proof of membership in an approved root without learning the secret; challenge and session are unique; supported traffic routes through Nym; root/policy provenance derives from BNB; verifier grants short-lived limited capability. For a one-time on-chain redemption, a relayer may submit a public nullifier and proof, **not** a wallet-identifying holder transaction.

**Why frequent:** normal sessions/requests can use short-lived proof challenges; policy and chain checks occur when necessary. Do not artificially fetch on every request solely to increase usage or fees: cache within declared freshness bounds.

## 3. Product boundaries / personas / JTBD
**Holder:** 'Let me prove eligibility repeatedly, without handing app owners a wallet address or issuer history.'
**Issuer:** 'Enroll eligible people, rotate membership policy, revoke access and avoid constant per-user status callbacks.'
**Verifier / app operator:** 'Integrate one reliable gating SDK and see proof validity and errors without collecting private identity.'
**Auditor/judge:** 'See verifiable BNB roots, transport traces, latency comparisons, bypass tests and failure recovery.'
**Integrator:** 'Embed a button/component or API; do not rewrite wallet, chain or identity infrastructure.'

**V1 included:** member enrollment, consent, browser-local secret, test issuer dashboard, epoch-based membership root, actual BNB contract deployment, proof verification, short-lived app access, mixnet-bound policy, RPC, full-group snapshot, proof verification, actual resource delivery, redemption submission/status, mandatory onchain ActionGate, independently installable SDK, route telemetry, status refresh and revocation, downloadable routing report, scoped SDK, documented direct-flow exceptions.
**V1 excluded:** universal W3C credential support, regulatory identity verification, cross-chain passporting, advanced wallet abstraction, commercial payment processing, identity recovery without a separate verification ceremony, arbitrary private on-chain transaction provenance, social recovery, mobile native, permissionless issuers, trustless revocation, full network anonymity, 'untraceable' marketing.

## 4. Competitive truth and differentiation
- **W3C Bitstring Status List v1.0:** already has group privacy, caching/CDN and privacy recommendations; its existence strongly limits claims that private revocation lookup is novel. Saesame must protect app-specific BNB RPC and verifier/API traffic in addition to status queries, and produce routing evidence.
- **Semaphore / anonymous-group proofs:** membership proofs and nullifiers are existing primitives, not our invention. We integrate them, record exact version and audit status, and never describe existing math as new.
- **Nym mix-fetch / anon-rpc:** established transport SDK/worker. Our contribution is *an end-to-end product policy and authorization adapter*, not a new mixnet.
- **VeilPass and related private token gates:** prove there is existing wallet-private eligibility competition; our narrower distinction is network-flow coverage, BNB chain anchoring and an evidence-grade policy/verification SDK.
- **WalletConnect / token gates / SIWE:** easy integration and good adoption but often stable-wallet identifiers; the right question is what customers pay extra to avoid.

**Competitive acceptance:** run side-by-side: conventional wallet gate, locally verified cached status list, and Saesame. Record payload identifiers, contacted hosts, visible client IPs, linkability at verifier, setup time, steady-state latency and user steps. An improvement must be demonstrated, not assumed.

## 5. Selected architecture (v1, with verified/unverified split)
### Trust and role graph
```
Issuer admin --(eligibility decision)--> Issuer service
    |                                         |
    | anchors policy/approved roots           | signs enrollment commitment
    v                                         v
BNB testnet GateRegistry <--- Nym mix-fetch --- Holder browser (secret/prover)
    ^                                              |
    | read root/policy through Nym                  | Nym mix-fetch (TLS)
    |                                              v
    |                                     Verifier API (stateless proof check)
    |                                              |
    |                                    signed 5-minute scoped capability
    |                                              v
    +------------------------------------ Gated BNB-connected dApp

Required on-chain one-time action:
Holder creates action-bound proof -> relayer submits to GateRegistry / ActionGate
 (public proof, gate and nullifier; relayer identity visible; not holder's address)
```
### Deployment surfaces
- **Browser:** Next.js/React static and server-rendered pages; credential secret and proof generation **only in browser** (IndexedDB encrypted with a locally held passkey-derived or explicit password key; test-only in-memory mode). No server-side proof generation or private-key upload.
- **Nym adapter:** `@nymproject/mix-fetch` on supported browser/Node runtimes; explicit `setupMixTunnel()` before any protected request; known allowed destination list; no transparent fallback to native `fetch`.
- **Issuer/admin API:** authenticated service for invitations, enrollment signatures, root membership updates and revocation operations. Trusted issuer decides who is eligible; application cannot independently prove real-world facts.
- **Verifier API:** Hono/TypeScript on Cloudflare Workers; calls the pinned BSC verifier via eth_call, validates proof, gate, public inputs, current root policy, expiry, domain challenge and replay, then issues ephemeral restricted capability. Logs structured codes and latency, **not** credential secrets, proof witnesses, personal identities or raw authorization tokens.
- **Contracts:** Solidity `GateRegistry` (issuer authority, root epoch, policy hashes, pause) and required `ActionGate` (nullifier spend and action event). Testnet chain ID **97**. No stable user-wallet mapping required in contracts.
- **Database:** Cloudflare D1 (SQLite) by default; Supabase PostgreSQL only via controlled migration. Store only operational information: tenant, gate, policy, root epoch, challenge TTL, consumed challenge hash, operator audit actions, aggregate counters. Credential holder secrets, issuer person->commitment mapping and granular traffic telemetry are excluded from the verifier DB.
- **Monitoring:** public health/latency aggregates; privacy-safe event budget; manual traffic capture in isolated test harness; encrypted and time-limited experiment artifacts; explicit opt-in for routing measurements.

### V1 proof system decision
Use a **reviewed Semaphore-compatible anonymous membership scheme** only after package and EVM verifier preflight, with member commitment, dynamic group root and context-bound nullifier. Do NOT invent a custom curve, Merkle hash, trusted setup or zk circuit. Pin dependency versions and published verifier contract source/commit. Require a separate external review before production claims. W3C status-list import is an optional compatibility adapter, **not the source of membership proof semantics**.

**Preflight blocker:** verify exact Semaphore v4 artifacts, supported depths, identity generation, Solidity verifier deployment and BSC gas cost. Do not assume an official BSC deployment; deploy the reviewed verifier if required. If blocked, a signature-only prototype may be documented as incomplete, but it fails the submission acceptance gate. Do not call it anonymous.

### Onchain versus offchain mode
**Mode A (frequent app access, MVP):** call the deployed BSC verifier using a read-only eth_call (no per-session transaction or gas paid by the holder), using the authoritative finalized registry root and policy; issue audience-bound short capability only on success. The RPC is a trusted computation/read service and the application verifier remains a policy enforcement point; not a consensus-recorded proof-verification transaction. Verifier can deny access; clients must not be told this is censorship-resistant.
**Mode B (required one-use BNB action):** a non-financial ticket is recorded on BSC testnet by ActionGate after verifying a real Semaphore-compatible proof against the current root. A funded service relayer submits it from its own account. Keep the redemption scope constant across roots, epochs, challenges, retries and relayers for that same gate/action. Only the current root and epoch authenticate eligibility. The action, proof, nullifier, ticket commitment, timestamps and relayer address are public; the holder commitment and secret are not proof outputs. This is application eligibility and duplicate-use enforcement. Nym protects transport; on-chain address privacy is outside the Nym competition scope.

## 6. Cryptographic protocol and canonical definitions
### Actors and keys
- Issuer signing key (key management via managed secret service; compromised issuer can impersonate or revoke members).
- Holder-generated random secret `s` (at least 256 bits from secure CSPRNG; browser local). Public commitment `C=Commit(s)` according to pinned proof SDK.
- Approved root `R_e` at epoch `e` covering active member commitments, with issuer authorization and immutable domain/chain/gate binding.
- Challenge `q` = cryptographically random 128+ bits, bound to origin, gate, intended audience, request kind, chainId 97, expiry and unique nonce.
- Scoped nullifier `N=Nullifier(s,scope)`, where **fresh login scopes** incorporate challenge to avoid cross-session stable tags; **redeem scopes** intentionally stay stable across repeats for one-use enforcement.

### Enrollment
1. Issuer authorizes eligibility through its own clearly documented process; no false claims of KYC or official accreditation.
2. Holder generates `s` locally and submits commitment through an authenticated enrollment link (may reveal identity to issuer; disclosed explicitly).
3. Issuer signs/admits commitment into a group and publishes latest root `R_e` plus policy epoch on BNB GateRegistry.
4. Holder stores local secret and derivation info, checks publisher signature and anchored root, and can export a user-encrypted backup (never silently cloud-sync).
5. Holder sees issuer trust and recovery limitations.

### Sign-in / access
1. Holder opens a gate. The static hosting CDN sees network access if loaded directly; this is outside mixnet-protected API scope unless explicitly routed.
2. `mixFetch` obtains gate policy, root via BNB RPC, and API challenge over supported TLS endpoints; tunnel ready before protected flow.
3. Holder locally proves member commitment in approved root with `scope=hash(domain,gate,challenge,epoch,purpose)`. Public data includes scope, root, nullifier and proof; private witness `s` and witness path stay local.
4. Verifier checks domain/audience/gate/epoch/TTL, matching chain root, proof, uniqueness of challenge and rate-limits; challenge consumption atomic (database unique insert or transaction).
5. Verifier returns signed, five-minute audience-specific bearer capability *over mixnet*; the resource server checks signature, permissions and expiry.
6. No stable holder identity or persistent cross-app pseudonym is put in capability. The verifier may still correlate via cookies, browser fingerprint, TLS/timing, optional account login, reused nullifiers or issuer collusion.
7. Fetch the private lesson JSON and ticket eligibility over the same strict transport: render sanitized data in the existing generic public shell, never navigate directly to a private URL. On Nym failure stop all protected flows, including resources and claims; no direct fallback.

### Root update / revocation
1. Authorized issuer removes commitment from active set and computes `R_(e+1)`.
2. Issuer submits authorized root update to BNB and waits configured finality/confirmation policy.
3. Verifier rejects proof under old root after a short, documented grace period (default target 0 for high-risk gates; all epoch policies explicit).
4. The resource server MUST check the current finalized root epoch on every protected resource request and reject stale capabilities at cutover; no expiry-only acceptance. Finality and already-delivered content remain residual limits.
5. On chain rollback/reorg or missing root, do not silently accept an unverified root. Show unavailable/pending status with recovery.

### Replay, Sybil and portability
- Challenge must expire; verifier atomically marks challenge as consumed. Same proof, same challenge -> reject. Fresh challenge -> new valid proof for legitimate member.
- One credential does **not** equal one unique human; eligibility issuer may enroll multiple credentials and users can share `s`; no claim of transfer resistance without holder binding or hardware custody.
- Onchain single-use uses the same scoped nullifier across retries and membership epochs; enforce atomic consumption. Credential rotation can create a new nullifier, so freeze replacement identities for an open campaign or disclose that one-use is per secret, not per person. Never claim unique humans.
- Distinct apps use distinct domain and scope to reduce correlation; proof contents, transport timing and reuse can still leak.

### Private witness acquisition (mandatory)
Use a whole-group public commitment snapshot for each gate epoch, not a member-specific witness endpoint. Serve one canonical byte representation at GET /v1/gates/{gateId}/snapshots/{epoch} through Nym; each user fetches the same bytes and builds the tree locally using the pinned Semaphore library. Preserve the library's insertion order, tombstone behavior and depth; root-update and browser code use the same encoding. The manifest commits to gate, chain, registry, epoch, root, snapshot digest, member count, tree format and version. Anchor the root and policy manifest hash on BNB, verify issuer authority, hash downloaded bytes and recompute the tree root before locating the local leaf. Root/manifest mismatch, excessive size, unsupported depth or stale epoch fail closed.

The snapshot exposes pseudonymous commitments and group size to any downloader; issuer may correlate these with enrollment. No member name, wallet, leaf index lookup, commitment query, conditional range request or holder identifier is sent to the snapshot server. For the pilot cap at 1,024 leaves and 128 KiB response (measure chosen library serialization); check limits prior to parsing, cache only valid snapshots until epoch changes. Set an illustrative minimum cohort of 20 seeded commitments in the demo and clearly distinguish real distinct members from seeded fixtures. For scale, investigate fixed-size chunk downloads covering the entire group, batching, or PIR only after measurement; never use a member-specific witness fetch as a silent optimization.

### Protected resource lifetime
The gate API grants a short-lived capability with trusted configured audience, resource class, root epoch and policy version. Send it only as an authorization header through strict Nym transport to the configured resource origin. A resource request is checked server-side (signature, audience, entitlement, expiry, live finalized epoch and pause); revoked epoch invalidates old grants after cutover. Return small JSON/text, no third-party scripts, embeds, redirect, external image, font, direct navigation or prefetch. Render in existing public shell as inert text or sanitized structured data. Deny unknown MIME types and redirects; no service worker caching, cookies, cross-origin credential forwarding, CDN caching or URL tokens. On expiry clear in-memory token and reauthorize. Once displayed, content cannot be recalled or prevented from being copied. Static host sees initial visit; use a generic shell URL without gate/member query parameters, no personalized SSR. The verifier/resource can correlate requests within the same short session; they must not get a stable member identifier from authorization.

### One-use action design: practice ticket
Issuer registers an immutable campaign actionId, gate, validity window, capacity, exact fixed action type and verifier. No money, token transfer, investment or financial claims. The holder generates a fresh ephemeral ticket secret/commitment; no wallet connection is needed. Domain-separate fixed encodings and field conversion using the chosen SDK, covered by JS/Solidity test vectors:
- stable scope = H(protocolVersion, chainId, ActionGate address, gateId, actionId, purpose REDEEM); no epoch, root, deadline, challenge or relayer in scope.
- proof message = H(protocolVersion, chainId, ActionGate address, gateId, actionId, currentEpoch, currentRoot, ticketCommitment, actionDeadline, purpose REDEEM). Both message and scope are recomputed by the contract; no trusting client-supplied values. Login uses separate challenge-specific scope and recomputed message.
- Contract validates that action is registered, open, unpaused, below capacity, proof root equals exact current registry root and epoch, public inputs match recomputed scope/message, and nullifier is unspent. Use chosen library verifier on these validated fields; do not rely on an SDK historical-root grace period. Mark nullifier spent then increment total and record ticket commitment atomically, all writes rolled back on failure. No external economic transfer.
- Relayer receives immutable proof payload via Nym, simulates, submits from a separate funded testnet key and tracks tx by (gate,action,nullifier). Capped per-campaign gas budget, bounded queue and proof validation before broadcast. Return the existing operation on duplicate request; never resubmit while inclusion is unknown. Confirm via receipt + current canonical state; pending/reorg requires reconciliation. A copied mempool proof can be submitted first but must create the same ticket commitment, not redirect or duplicate the ticket. The legitimate holder may read the receipt and prove control of its ticket secret later. Relayer may censor; no promise of unlinkable behavior against collusion or network timing.
- Root updates: old proof must fail even if cryptographically valid under a former root. Re-proving with a new root preserves the spent nullifier. A non-revoked member already redeemed cannot redeem again. A revoked member cannot newly redeem. Issuance secrets cannot be rotated during an open action without explicit recovery policy, because one-use is by credential rather than human.

## 7. Contracts (proposed interfaces, not compiled)
```solidity
interface IGateRegistry {
  struct Gate { address issuer; bytes32 root; uint64 epoch; bytes32 policyHash; bool paused; }
  event GateCreated(bytes32 indexed gateId, address indexed issuer, bytes32 root, uint64 epoch);
  event RootAdvanced(bytes32 indexed gateId, uint64 indexed epoch, bytes32 root);
  event PolicyChanged(bytes32 indexed gateId, bytes32 policyHash);
  event GatePaused(bytes32 indexed gateId, bool paused);
  function createGate(bytes32 gateId, bytes32 root, bytes32 policyHash) external;
  function advanceRoot(bytes32 gateId, bytes32 expectedOldRoot, uint64 expectedEpoch, bytes32 nextRoot) external;
  function setPolicyHash(bytes32 gateId, bytes32 newHash) external;
  function setPaused(bytes32 gateId, bool paused) external;
  function getGate(bytes32 gateId) external view returns (Gate memory);
}
interface IActionGate {
  event Redeemed(bytes32 indexed gateId, bytes32 indexed actionId, bytes32 indexed nullifier, bytes32 ticketCommitment);
  function registerAction(bytes32 gateId, bytes32 actionId, uint64 deadline, uint32 capacity) external;
  function redeem(bytes32 gateId, bytes32 actionId, uint64 epoch, bytes calldata proof,
      bytes32 nullifier, bytes32 ticketCommitment) external;
  function usedNullifier(bytes32 gateId, bytes32 actionId, bytes32 nullifier) external view returns (bool);
}
```
**Invariants:** only issuer may mutate its own gate; no zero roots; monotonic epoch; expected-old-root guards concurrent updates; root must be valid under the selected proof scheme; reentrancy guarded for action mode; no replay per `(gateId,actionId,nullifier)`; proof binds ticket commitment, stable scope, current root, epoch and chainId; only gate issuer registers immutable actions; capacity and deadline enforced; no reset of spent mapping on root update; pause blocks new access; administrative changes auditable. Deploy with exact compiler/verifier params pinned after tests. `GateRegistry` does not store member PII or a wallet->member list. No upgrade authority without explicit multisig/timelock and documented trust. **Do not deploy ActionGate for production-value assets without independent review.**

## 8. Backend API specification (v1 draft)
**Response envelope:** `{ ok, data?, error?: {code,message,retryable}, requestId }`; timestamps UTC ISO 8601; JSON validated with zod; rate limits by tenant/request class; auth-required admin endpoints; no client-supplied issuer identity trusted.

| Method and endpoint | Actor | Inputs | Output / security condition |
| --- | --- | --- | --- |
| `GET /v1/health` | public | none | health only, no PII |
| `GET /v1/gates/:gateId/snapshots/:epoch` | holder via Nym | public gate/epoch only | identical bounded canonical snapshot, no holder-specific response |
| `GET /v1/resources/:resourceId` | holder via Nym | scoped capability in header | current epoch authorization, inert JSON, no-store |
| `POST /v1/redemptions` | holder via Nym | gate, action, epoch, proof, nullifier, ticketCommitment | idempotent operation; validate proof and cap gas prior to enqueue |
| `GET /v1/redemptions/:operationId` | holder via Nym | random operation ID, session-bound status capability | pending / confirmed / rejected / reconciling; no identity history |
| `GET /v1/gates/:gateId` | holder over Nym | gate ID | versioned policy, signed root reference, TTL |
| `POST /v1/challenges` | holder over Nym | gateId, origin, purpose, idempotency key | nonce, expiresAt, chainId, policy hash; not stable user ID |
| `POST /v1/verify` | holder over Nym | gateId, proof, root, challenge, nullifier, origin | signed scoped capability or specific error; consume challenge atomically |
| `GET /v1/issuer/gates` | issuer admin | auth | own gates only |
| `POST /v1/issuer/gates` | issuer admin | policy, root | create gate + status pending tx |
| `POST /v1/issuer/enrollments` | issuer admin | commitment, eligibility evidence reference | issuance acknowledgement; no secret |
| `POST /v1/issuer/revocations` | issuer admin | commitment reference | queued epoch update + BNB tx |
| `GET /v1/issuer/roots/:gateId` | issuer admin | gateId | root history, tx receipts |
| `GET /v1/routing/report` | authorized evaluator | opted-in sample ID | redacted signed evidence/manifest |

**Challenge record:** `id`, `gate_id`, `hash(nonce)`, `origin_hash`, `purpose`, `policy_hash`, `root_epoch`, `expires_at`, `consumed_at`; insert conflict must fail. Capability: `aud`, `iss`, `gate`, `rights`, `iat`, `nbf`, `exp`, `jti`; avoid subject unless explicitly documented. Include epoch and policy version and check them against finalized registry state on protected resource calls. Origin header is not authentication: bind configured audience, challenge and resource policy in server state. Browser uses short-lived holder capability only in memory; protect against XSS; do not promise stolen bearer-token resistance. Do not log proof bytes, nonce in plaintext, capabilities or user IP. Prevent CSRF/cross-site origin confusion; strict CSP; CORS allowlist; HTTPS only.

**Error taxonomy:** `TUNNEL_UNAVAILABLE` (no fallback); `STALE_ROOT` (refresh); `BAD_PROOF`; `INVALID_CHALLENGE`; `CHALLENGE_USED`; `REVOKED`; `GATE_PAUSED`; `ISSUER_UNTRUSTED`; `CHAIN_UNAVAILABLE`; `POLICY_CHANGED`; `RATE_LIMITED`; `PROOF_UNSUPPORTED`; `CAPABILITY_EXPIRED`. Stable errors across UI/SDK/API. Retry errors never resubmit one-use actions blindly.

## 9. Storage, privacy budget, telemetry and secrets
**Logical database tables (no user PII in verification store; D1 primary, Supabase migration adapter):** `tenants`, `gates`, `issuer_admins`, `gate_policies`, `epochs`, `challenge_hashes`, `issuer_commitments` (in issuer-isolated store), `proof_metrics_daily` (aggregated), `root_jobs`, `tx_receipts`, `redemption_operations` (unique gate/action/nullifier, bounded restricted proof queue, purge on definitive result), `snapshot_manifests`, `test_run_manifests`, `admin_audit_log`.

**Indexes:** `(gate_id,epoch)` unique, `challenge_hash` unique, `(gate_id,created_at)` for roots, `(tx_hash)` unique; TTL cleanup for challenges. `issuer_commitments` may correlate enrolled persons and must not join verification events. **Data retention targets:** challenges 24 h max after expiry; anonymized aggregate metrics 30 d; test packet captures opt-in, encrypted, delete in 7 d; admin auditable operations 90 d as pilot policy. Actual buyer/legal policy may supersede.

**Secrets:** local holder secret never remote; issuer signing/chain key in platform secret manager; no private keys in client or GitHub Actions logs; test deployer isolated funded testnet key, replaceable. Separate issuer key, relayer key and CI deploy credentials. Testnet-only ActionGate must pass contract review and verification before enabling redemption. Production deployment remains out of scope.

## 10. Nym privacy enforcement and routing report
**Mandatory route inventory:** record actual destinations, transport, who sees metadata, purpose, payload class and exception reason. Protected holder flows are (F1) BNB RPC current root/policy read; (F2) policy and challenge; (F3) complete epoch snapshot; (F4) proof verification; (F5) gated content; (F6) redemption proof submission and status. Follow F6 through relayer -> BSC RPC as a distinct server-side connection. Service-to-chain reads/writes expose the operator's IP, not directly the holder IP, and cannot be labelled browser mixnet traffic. Record analytics, fonts, redirects, wallet extensions, proof artifact fetches, DNS, static shell, third-party SDK calls, gateway/topology bootstrap and all other traffic.

**Enforcement:** every F1–F6 request uses one audited privacyFetch adapter and authenticated TLS destination allowlist. Browser CSP in strict mode excludes the protected origin from direct connect-src (test actual Nym worker/gateway behavior); allow the required Nym topology/gateway and local assets only. Avoid hosting protected API on shell origin. No direct fallbacks; preflight dynamic WSS connectivity and SDK restrictions, including RPC hostname and exit-allowed HTTPS ports. Separate baseline harness from production shell, with its own profile, CSP, and synthetic data. Network requests from static page navigation and untrusted extensions are exceptions; no third-party resources after verification, and no personalized first-load routes. Add lint/dependency review, browser CDP/HAR, request interception tests and a deployed-header audit. Detection does not stop requests retroactively; label detection-only outcomes. If CSP cannot block a claimed path, disclose as unresolved and do not certify strict mode.

**Evidence protocol:** measured, repeatable, no fabricated outputs. Use controlled echo service to compare direct client and Nym exit, and compare exit with Nym published gateway metadata where possible. Run the real browser path in a fresh profile, plus a supported Node harness as a secondary check. For browser include CDP network/WS events and actual destination-side receipt logs using random experiment request IDs; no raw credentials, tokens, IP-person association or live private data. For Node use Nym guidance on supported net.client.socket diagnostics, fresh processes or baseline after protected run, and note reused sockets, UDP, worker and same-gateway limitations. Run positive and negative direct-injection cases (including resource fetch, witness per-leaf path, navigation/redirect, SDK, tunnel disconnect). A protected request reaching destination directly fails the test.

**Measurements:** compare at least F1, F4 and F5 on identical read/verification/content workloads; also benchmark F3 and F6 request/status path when possible. For stateful operations use unique synthetic fixtures per trial and distinguish request time, chain confirmation and finalization. Run 30 attempts per route/flow as an engineering target, record failures separately; no cherry-picking. Report sample count, success/failure, median/p95, bytes, retry count, browser/network/runtime/SDK version, testnet block/time, cold tunnel initialization separately, and measurement method. The baseline must never expose actual holder credentials. Publish redacted machine-readable results, scripts, schema, readable report, transaction hashes and manifest SHA-256 digests of the public artifacts. Keep raw client IP and sensitive capture private with explicit consent and retention. Publish comparison result and exit attribution, not unredacted direct IP; provide private verification or local reproducible echo test.

**Required commands (implement, do not assume exist):** pnpm test:routing, pnpm evidence:collect, pnpm evidence:verify, pnpm test:external-sdk. Include a fixture manifest, clean-clone instructions, actual commands and exact test statuses; blocked or skipped is not pass. Bundle local non-live fixture tests separately. External evaluator can reproduce the result without privileged credentials, except isolated deployment/issuer operations whose steps are documented.

**Liveness:** retain tunnel during session when supported, show initialization and timeout state, avoid unnecessary network round trips; pause on disconnect rather than exposing the user. Cache only current authenticated snapshots and safe public metadata. Tune request timeouts from measured runtime performance. Source IP alone is insufficient to prove all app routes are protected. No claim of global traffic-correlation resistance.

## 11. Threat model with residual leakage
| Threat/adversary | Attack or leak | Control | Residual limitation |
| --- | --- | --- | --- |
| Curious app operator | Correlates repeated access | challenge-specific scope, no stable identifier, short capability, safe logs | can still fingerprint browser or correlate access timing |
| Issuer | Maps enrollment identity to group | issuer only gets commitment, no per-use verification callback | issuer knows enrollment list; collusion and small group anonymity remain |
| RPC provider | Learns holder IP + gate reads | mixnet route for BNB `eth_call` | exit sees destination and public gate query |
| Nym entry gateway | Observes member IP | mixnet hides final destination from entry | entry sees IP; strong traffic correlation out of scope |
| Nym exit gateway | Sees destination / unencrypted payload | TLS; no cookies or stable identifiers | exit sees destination IP/port and timing |
| Malicious relayer | Withholds, copies or misdirects claim | proof-bound ticket, stable nullifier, capped relayer + idempotent status | timing and censorship remain |
| Snapshot server | Identifies holder by path or returns wrong root | whole-group identical download, local witness, anchored digest/root | public commitments and group size |
| Resource host | Direct request, tracking subresource, token forwarding | strict transport/CSP, inert data, no redirects/caching, epoch check | within-session linkage, content once disclosed cannot be recalled |
| Root rotation | Same credential redeems again | immutable campaign scope without epoch/root | new credential can have new nullifier |
| Compromised issuer | Inserts fraudulent roots, revokes users | onchain issuer authority, rotation and monitoring | no autonomous proof of legitimate issuance |
| Credential theft/share | Another party proves membership | encrypted local storage, warnings, revocation | cryptographic proof does not ensure nontransferability |
| Replayed proof | Reuses valid transcript | challenge binding + atomic consumption; action nullifier | verifier DB outage may block login; race tests mandatory |
| Root rollback/reorg | Old revoked member accepted | chain confirmation policy and monotonic epoch | chain finality assumptions remain |
| Web extension/analytics | Sends direct tracking traffic | CSP, no analytics, policy fetch adapter, traces | browser extension traffic uncontrolled |
| Root/credential collision | Cross-tenant / cross-chain authorization | domain-separated hashes incl chainId gateId epoch | pinned crypto SDK must be audited |
| Timing and size leakage | Fingerprints membership or app use | bounded request sizes, batching policy, telemetry review | mixnet is not a perfect global anonymity guarantee |
| Cloud admin | Correlates app sessions from logs | disable proxy access logs where feasible, no stable bearer identity | hosting and issuer access remain trust assumptions |

**Claims allowed:** 'Protects supported outbound verifier/RPC requests with Nym; verifies issuer-authorized group membership without sending a stable wallet address in the proof flow; authenticates BNB-root policy; has independent routing measurements.'
**Claims prohibited:** 'Full anonymity', 'issuer cannot identify the user', 'every network request is hidden', 'no trace on chain', 'zero-knowledge if proof system unimplemented', 'standards-certified KYC', or 'no tracking whatsoever'.

## 12. UX / screens / accessibility
1. **Landing:** honest one-sentence promise, 'What's protected' / 'What's not' panel and privacy status.
2. **Holder onboarding:** purpose, issuer trust, credential terms, create secret (locally), encrypted backup choice, not a mandatory wallet connection.
3. **Issuer dashboard:** create gate, membership count, root version, rotate, revoke, publish receipt, history, pause; privileged actions explicit confirmation.
4. **Gate embed:** 'Check my eligibility' button, Nym initializing/connected state, consent to protected verification, progress, actionable failure state.
5. **Access result:** render actual protected lesson content via Nym with epoch-checked capability; offer Claim practice ticket with relayer submission, pending/final/reconcile states, link to testnet receipt and no wallet connection. Never show witness or holder wallet.
6. **Routing proof console:** protected-flow inventory with measured cards, direct vs Nym IP checks, bypass result, latency plot (measured only), export evidence.
7. **Integration docs:** 10-minute SDK example, CORS/CSP settings, env file, architecture, errors and trust boundaries.
8. **Recovery:** credential lost means issuer re-enrollment; no fake magic restoration. Backups user encrypted.

**Quality:** keyboard-first, ARIA/live state, high-contrast, mobile-aware (desktop Chromium first), no trackers, dark/light mode; user can tell protected vs unprotected requests. Do not falsely display a 'private' badge before tunnel and traffic checks confirm route.

## 13. MVP demo script (3 minutes, evidence-led)
- 0:00–0:20: demonstrate incumbent gate revealing a stable wallet/IP; introduce Saesame, one membership and recurring access with scoped proof.
- 0:20–0:45: show BSC registry and actual root tx; fetch identical snapshot through Nym, reconstruct root and witness locally. Show no per-member request.
- 0:45–1:15: member proves eligibility then opens a real private lesson through Nym from independent host origin; nonmember denied.
- 1:15–1:50: claim one onchain workshop ticket without holder wallet transaction, show relayer tx and action state; duplicate denied. Confirm scope remains constant after root rotation.
- 1:50–2:15: revoke another credential, fail stale and revoked proof; existing grant rejected at cutover; valid member still reads.
- 2:15–2:45: tunnel teardown blocks content and claim; routing evidence including F1/F4/F5 baseline, masked IP comparison and injected bypass. Show reproducible report.
- 2:45–3:00: SDK install evidence, customer workflow, clear limits and repo/demo links. External pilot claims only if obtained.
Use confirmed prerecords for slow transactions, disclose cut points and provide uninterrupted raw testnet reproducibility. No mocked result is represented as live evidence.

## 14. Acceptance tests and measurable quality gates
| ID | Test | Expected behavior |
| --- | --- | --- |
| CR-01 | Valid group member, fresh challenge | authenticated capability issued |
| CR-02 | Non-member or manipulated proof | hard reject, no capability |
| CR-03 | Old epoch after revocation | reject after published cutover |
| CR-04 | Same challenge concurrently 10 times | exactly one successful consumption |
| CR-05 | Cross-gate or cross-domain proof replay | reject |
| CR-06 | Alter action recipient / chainId / gate | reject |
| CR-07 | Timeout and Nym tunnel disconnected | fail closed, no direct sensitive request |
| CR-08 | Inject native fetch in protected path | lint/browser harness catches it |
| CR-09 | Three actual BNB-related flows through mix | trace, IP, direct-vs-mix latency evidence |
| CR-10 | Wallet extension makes clearnet request | marked as unprotected; no false privacy claim |
| CR-11 | Gate issuer changes root concurrently | monotonic version, no fork silently accepted |
| CR-12 | Expired capability and scope mismatch | reject |
| CR-13 | Onchain single-use nullifier race | exactly one successful spend |
| CR-14 | Logged data audit | no secrets, full credential, proofs or IP-person linking |
| CR-15 | Cold start / packet loss | measured timeout and retry, no transparent fallback |
| CR-16 | Independent SDK host from clean clone | install published package or tarball, separate origin, no private monorepo imports; verify success and failures |
| CR-17 | Same credential re-proves after root update | same redemption nullifier; spent remains rejected |
| CR-18 | Revoked or historical-root redemption proof | contract rejects even if library would accept historical root |
| CR-19 | Copy proof, mutate ticket, action or deadline | mutation rejected; exact copy creates at most original ticket |
| CR-20 | Download snapshot from two seeded clients | identical response, recomputed canonical root; no path/index/commitment query |
| CR-21 | Wrong/truncated/oversized snapshot | fail closed and never prove against forged root |
| CR-22 | Gated content direct fetch / redirect / image injection | blocked or caught as failed test; no protected bytes direct |
| CR-23 | Stolen expired/wrong audience/stale epoch capability | reject; current epoch after cutover required |
| CR-24 | Relayer timeout and competing attempts | reconcile existing operation, no extra ticket or duplicate payout |
| CR-25 | Fresh evidence verification | manifest hashes, counts and timings independently reconstruct; no raw IP or credentials |
| CR-26 | Open action identity re-enrollment | disallow replacement in pilot or disclose scope limitation |

**Benchmark targets are hypotheses, not observed data:** browser UI interaction <100 ms for local stages; proof generation <10 s on a typical dev machine; post-tunnel proof-submit p95 <15 s (to verify empirically); successful requests >=95% in controlled runs; 0 direct protected requests in failure tests; all F1–F6 inventory, at least 3 real flow classes benchmarked, 30 direct and 30 Nym runs each; per-tenant resource limit to protect backend. If network limitations make latency target unrealistic, publish the observed value, revise UX, and do not conceal it.

## 15. Repository plan / tooling
```
saesame/
  CLAUDE.md
  README.md
  LICENSE
  package.json, pnpm-workspace.yaml, pnpm-lock.yaml
  .env.example, .gitignore, .nvmrc
  .claude/settings.json
  apps/web/                 Next.js frontend and verifier demo
  apps/api/                 Hono Worker issuer and proof verification endpoints
  packages/nym-transport/   privacyFetch, tunnel init, strict routing, instrumentation
  packages/proofs/          Semaphore adapter, proof structs, validation
  packages/sdk/             React component and TypeScript verify client
  packages/contracts/       Foundry GateRegistry, required ActionGate
  packages/types/           API types, schemas, canonical encodings
  packages/storage/         D1/Supabase DB and R2/Supabase Storage adapters, concurrency tests
  apps/api/migrations/      D1 SQL and separately versioned PostgreSQL SQL
  apps/api/jobs/            outbox, queue consumers, scheduler and reconciliation
  tests/e2e/                Playwright browser flows
  tests/security/           replay, race, censorship, route leaks
  tests/routing/            source IP, bypass, p50/p95 harness
  docs/PRD.md
  docs/ARCHITECTURE.md
  docs/THREAT_MODEL.md
  docs/INTEGRATION.md
  docs/CREATED_EVIDENCE.md
  examples/external-host/     independent package-only fixture (also separate repo)
  evidence/public/           redacted machine-readable evidence + manifest
  docs/ROUTING_REPORT.md
  docs/DEPLOY.md
  docs/LIMITATIONS.md
  docs/EVIDENCE.md
  docs/COMMERCIAL.md
  deployments/              env templates and deployment manifests
  .github/workflows/        typecheck, tests, contracts, security
```
**Runtime:** Node 24 LTS where supported, pnpm managed by Corepack, TypeScript strict, React/Next.js, Hono, zod, viem, Foundry, D1/SQLite, Supabase PostgreSQL and private Storage adapters, Playwright, Vitest. Pin exact versions in lockfile **after SDK compatibility test**; do not guess latest Nym/Semaphore/Next compatibility. No npm `--force` to hide peer mismatches. Test ephemeral local chain with Anvil, then BNB testnet chainId 97. Prefer reusable audited primitives instead of custom cryptography.

### Independent SDK installation (required)
Package the holder SDK as @saesame/sdk (proposed namespace, use a local packed tarball until ownership is verified). Expose createSaesameClient(config), connect(), getPolicy(gate), proveAccess(gate), fetchResource(id, capability), claimTicket(action), getRedemptionStatus(id), disconnect(); these are proposed typed application APIs, not Nym exports. Route all protected calls through the SDK transport; never give the host a naked bearer token or a witness. Return typed status/error and minimal rendered resource data; keep session credential and proof secret inside the client, with host trust clearly disclosed (host JS can read browser memory; it must be trusted). For a stronger boundary later, isolate holder operations in a distinct origin with carefully constrained message interface.
Required acceptance: export package tarball, install in a minimal separate Vercel-hosted app with its own origin/repository and no monorepo aliases, shared database or private imports. Configure issuer/gate/audience/API allowlist; no access to private keys. Show two host apps with distinct scopes, resource authorization and direct-injection/tunnel-down tests. Record clean install commands, lockfile and deployed URLs, exact errors and setup time; ask an external developer to reproduce from README. A developer-controlled host verifies portability; a genuinely independent adopter is distinct and must never be misrepresented. Publish adoption metrics from real usage only.

## 16. Cloud environment: Claude Code + GitHub + Vercel + Cloudflare

**Locked hosting and privacy decisions:** Vercel is the only frontend host, including the independent SDK consumer. Nym is the only protected browser transport. No alternate frontend deployment or clearnet fallback; if either is unavailable, report blocked and restore service. Cloudflare Workers + Hono is the primary API, issuer, verifier and relayer. Cloud development VM is for coding, not hosting. Backend-only Render is a last-resort, owner-approved migration if deployed Worker preflight fails and a permitted paid Worker upgrade is unsuitable. It must preserve the same API, strict Nym origins, chain verifier and authoritative data; never silently switch.

### Cloudflare service map and ownership
| Component | Primary | Contingency |
| --- | --- | --- |
| Frontend & independent app | Vercel, distinct projects/origins | None |
| Holder protected requests | Nym browser mixnet | None; fail closed |
| Backend | Cloudflare Workers + Hono | Owner-approved Render backend only |
| Database | D1 binding DB | Controlled Supabase PostgreSQL migration |
| Private content & public snapshots | Private R2 binding CONTENT | Private Supabase Storage via controlled migration; no public bucket |
| Event jobs | Cloudflare Queues JOBS | Durable DB outbox + bounded scheduled drain |
| Schedules | Cloudflare Cron Triggers | cron-job.org authenticated server endpoint |
| Relayer coordination | Atomic data-store lease/unique claims | Durable Object only where necessary |
| Cryptographic verification | Pinned BSC verifier eth_call + ActionGate | Fail closed on unsupported or unavailable verification |

### Verification trust and performance
The Worker must reconstruct expected public proof signals from validated server policy, chain, gate, message, scope, challenge and root; never accept a client verdict. Read registry plus verifier using the same pinned finalized block (or a validated conservative finality strategy), verify chain ID 97, expected contract addresses and deployed bytecode/artifact identity; resolve all inconsistent RPC responses or timeouts by failing closed. Use viem read-only eth_call against reviewed Semaphore verifier. False, revert, mismatch, stale root or transport failure cannot issue a capability. Recheck policy/current finalized epoch at authorization linearization and on every private resource request. RPC provider sees public proof inputs and service IP/timing; no holder IP, secret or witness should be sent from the Worker. RPC trust and possible provider correlation remain explicit. ActionGate still validates onchain and atomically spends a stable nullifier; read-only verification does not replace the required redemption transaction.

Cloudflare Free planning limits (recheck account and current docs): 100k requests/day, 10 ms CPU/HTTP and Cron invocation, 128 MiB isolate memory, five Cron Triggers account-wide. I/O wait excluded from CPU but signing, JSON, tree work and proof generation can exceed limits. Generate proofs and witnesses in browser; bound payloads, snapshots and batch sizes, measure deployed p50/p95 CPU and memory. Do not claim compatibility before real remote tests. Target free; if fails, stop and propose paid Worker or owner-approved Render backend; no unapproved spend.

### Durable state, jobs and controlled migration
D1 is authoritative operational database. Use parameterized SQLite and primary-consistent reads for security decisions. Atomic conditional UPDATE ... WHERE consumed_at IS NULL AND expires_at > now; only the one successful claim may issue a capability. Unique (gate, action, nullifier), operation ID, issuer epoch and tx hash. Atomic transaction/DB.batch for dependent writes; ensure a failed conditional operation cannot cause later batch statements to mutate state. Use separate database or service boundary for issuer-identifying data. Do not expose D1 credentials or Supabase service-role credentials to client. Queue messages contain opaque operation IDs, not proof bytes or identity. Persist outbox before enqueue, lease/claim atomically, reconcile nonce/tx hash before retry, acknowledge after durable status; cap gas and retries, DLQ and recover expired queue items from authoritative database. Restricted proof payload may be stored for the minimum necessary pending operation with expiry and removal at terminal result. No raw proofs in logs.

If D1 quota/capacity or reliability is insufficient, owner selects Supabase PostgreSQL via an adapter with matching transactional semantics (server-side SQL/RPC transaction or restricted DB connection, no browser service role). Freeze writes, drain or reconcile in-flight jobs, export encrypted snapshot, verify row counts/digests/unique keys and chain state, migrate, run race and replay tests, switch one authoritative DB, and rollback only via reviewed state reconciliation. Never automatic failover or dual independent writers. No need to provision Supabase until needed. R2 private responses always through authorized Worker; disable public bucket URLs, redirects, CDN caching and per-holder analytics. Use identical canonical group snapshots and gated resource delivery via Nym. If R2 is unavailable or capacity constrained, use private Supabase Storage with a separate object-driver adapter. Copy immutable objects and versioned manifests with digests and size verification, validate access checks and negative tests, switch OBJECT_DRIVER once by approved controlled cutover. Backend fetches objects using server-only credentials after current epoch and capability checks; stream over the same Nym API, no direct or signed client URL, no redirect, no public buckets or CDN cache. Roll back only to verified unchanged objects. D1 may remain primary even if object storage moves; changes are independent. Supabase private storage docs: https://supabase.com/docs/guides/storage/buckets/fundamentals .

### Scheduler specification
| Job | Schedule UTC | Behavior |
| --- | --- | --- |
| Reconcile | */1 * * * * | Bounded pending tx/outbox sweep; recovery |
| Sync and health | */5 * * * * | Root snapshot refresh and RPC/service health; not authorization source |
| Maintenance | 0 * * * * | Bounded expired challenge and payload cleanup |

Check existing Cron slots before enabling. If limited, run the same job runner through remaining slots or use cron-job.org HTTPS POST to an internal route with separate high-entropy bearer token in header, never in URL. Reject missing/wrong token, invalid method/job, oversized requests; compare securely; enforce leases and idempotent time windows, log only aggregate outcomes. Do not expose holder data or raw proof in responses. Disable duplicate schedules; do not use external jobs to bypass CPU or wake a sleeping backend. Cron failure cannot make an obsolete root acceptable. No holder protected flow uses this internal route.

### Owner accounts and sequence
1. Owner connects GitHub private repo to Claude Code web and Vercel; enable account 2FA. Create two Vercel projects after code exists, distinct frontend origins.
2. Owner signs into Cloudflare, checks quotas and existing Cron slots; authorizes minimal account/project scopes for deploy or deploys personally. Create D1 database, R2 private bucket, queue + DLQ and Worker through reviewed deployment steps.
3. Claude prepares architecture, dependency pinning, binding schema, migration and tests. Provider IDs are nonsecret; credentials are not sent to Claude. Owner reports platform authorization already granted; verify actual scope and account before creating only intended free-tier project resources. Confirm testnet transaction scope/cap before broadcasting; separately approve paid changes.
4. Owner reports deployer testnet key already configured; owner funds it. Claude generates relayer and issuer signing keys and two app secrets and provisions Worker Secrets directly. Report public relayer address for owner funding (or obtain explicit limited tBNB transfer approval), then deploy approved contracts on chain 97 via environment-reference signer; report public addresses and receipts.
5. Configure Vercel public values and Worker secret bindings through provider UI or owner-controlled CLI/CI. Never paste secrets into chat or repo. Enable explicit allowlists; test Nym exits against Cloudflare challenges/WAF, disable inappropriate challenge/analytics on scoped protected APIs but preserve auth and abuse controls. Avoid IP-based per-holder rate limits.
6. Run actual browser Nym flows from authorized environment and deployed Worker compatibility measurements; no fallback for Nym or Vercel. Record actual evidence. Verify package-only Vercel host and privacy gates.

### Environment variable matrix (proposed names)
| Variable or binding | Location | Classification |
| --- | --- | --- |
| NEXT_PUBLIC_CHAIN_ID=97 | Vercel | public |
| NEXT_PUBLIC_BSC_RPC_URL | Vercel | public, via Nym for protected flow |
| NEXT_PUBLIC_GATE_REGISTRY | Vercel | public deployed registry |
| NEXT_PUBLIC_ACTION_GATE | Vercel | public deployed action |
| NEXT_PUBLIC_API_BASE_URL | Vercel | public Cloudflare API |
| NEXT_PUBLIC_PRIVACY_MODE=strict | Vercel | mandatory; cannot relax |
| APP_ALLOWED_ORIGINS | Worker | exact Vercel origins |
| BSC_TESTNET_RPC_URL | Worker secret if private | service RPC |
| GATE_REGISTRY_ADDRESS, ACTION_GATE_ADDRESS, SEMAPHORE_VERIFIER_ADDRESS | Worker | public pinned addresses |
| DB, CONTENT, JOBS, JOBS_DLQ | Worker bindings | D1, R2, Queues; not secret strings |
| DB_DRIVER=d1 | Worker | alternate supabase only after DB migration |
| OBJECT_DRIVER=r2 | Worker | alternate supabase after object migration |
| SUPABASE_STORAGE_BUCKET | Worker | private fallback bucket name only |
| SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY | Worker | only if database or private object-storage fallback enabled; key secret |
| SCHEDULER_DRIVER=cloudflare | Worker | alternate external only as approved |
| SCHEDULER_AUTH_TOKEN | Worker secret | external scheduler only |
| ISSUER_SIGNING_KEY, CAPABILITY_SIGNING_PRIVATE_KEY, ADMIN_AUTH_SECRET | Worker secrets | isolated, never frontend |
| CAPABILITY_VERIFY_PUBLIC_KEY | Worker/web | public |
| RELAYER_PRIVATE_KEY | isolated Worker secret | Claude-generated limited testnet signer; direct secret provisioning, never display |
| RELAYER_MAX_GAS_BUDGET_WEI | Worker | owner-approved cap |
| DEPLOYER_PRIVATE_KEY | owner-configured secure Claude environment / isolated signer | environment-reference use only; never display or copy |
| NYM_EXIT_PREFERENCE, ROUTING_REPORT_ENABLED | browser/test | public optional exit, consented tests |

### Owner-confirmed handoff and service-key provisioning
Owner reports Cloudflare and other provider integrations authorized, and DEPLOYER_PRIVATE_KEY configured in the secure environment. Actual access, chain, key presence and funding have not yet been verified. Check presence as boolean without printing values, public address and chain 97 balance only; do not expose or move the key. Once the scoped testnet deployment is approved, signing process may consume it via environment reference. Never deploy on mainnet, import personal wallet, or send funds beyond explicit testnet cap. No need to ask owner to reconfigure already working integrations.

Claude owns generation of RELAYER_PRIVATE_KEY (new dedicated secp256k1 testnet wallet), ISSUER_SIGNING_KEY (format required by pinned issuer/contract), CAPABILITY_SIGNING_PRIVATE_KEY (separate pinned asymmetric signing scheme), ADMIN_AUTH_SECRET (at least 32 CSPRNG bytes). Use validated crypto libraries and direct secret-manager input via supported authorized CLI/API; never put raw values in command arguments, terminal transcripts, logs, prompt, files, Git, deployment configs or browser variables. Disable shell trace; provision only absent secrets, do not rotate existing keys without migration approval. If secure non-disclosing path is not available, stop for owner secure input rather than expose. Report only secret names/status, public key/address as appropriate and public relayer funding address. Owner funds deployer and relayer with tBNB or explicitly authorizes capped testnet transfer. Set gas cap and verify balances before submitting.

### Go/no-go acceptance
P0: deployed Worker verifies real valid/invalid/stale proofs through BSC eth_call, measures CPU/memory, real browser Nym reaches API and protected resource, Vercel shell cannot bypass mixnet. P1: D1 challenge races and redemption races, duplicate queue events, queue-send failure, tx timeout/reconciliation, revoked root and resource denial. P2: backup/export restore rehearsal, scheduler authentication/idempotence, separate Vercel SDK host. Test alternate database semantics before claiming fallback ready. Provider quota failures are errors, not permission to weaken privacy. No claims of provisioned infrastructure, successful tests or actual cost until measured.

### Provider references
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- D1 transactions: https://developers.cloudflare.com/d1/sql-api/sql-statements/
- Queues limits: https://developers.cloudflare.com/queues/platform/limits/
- Workers docs: https://developers.cloudflare.com/workers/
- Cron documentation: https://developers.cloudflare.com/workers/configuration/cron-triggers/
- Vercel: https://vercel.com/docs
- Supabase: https://supabase.com/docs
- cron-job.org: https://cron-job.org/
- Semaphore verifier interface: https://github.com/semaphore-protocol/semaphore/blob/main/packages/contracts/contracts/interfaces/ISemaphoreVerifier.sol

## 17. Seven-day build plan (preparation sprint, ambitious)
- Day 1: actual Nym browser RPC and API transport, CSP/leak preflight; pin proof stack; deploy or simulate verified Semaphore v4 verifier on BSC-compatible local chain and estimate gas; recruit external integrator immediately.
- Day 2: implement GateRegistry, ActionGate, stable scope/message test vectors and old-root/rotation invariants; seed whole-group snapshot.
- Day 3: local witness/proof, challenge verification, scoped grant and actual protected content. Implement mixed-path proof and content in the generic shell.
- Day 4: deploy testnet verifier and contracts after owner authorization, implement bounded relayer and ticket redemption with confirmation/reorg recovery. Run double-use across epochs.
- Day 5: Nym all protected paths, strict CSP and actual snapshot/content leak tests. Package SDK and integrate in separately hosted independent app; run external reviewer clean install if available.
- Day 6: reproduce 30 x routes x selected flows target, verify direct/mix IP and bypass, publish redacted artifacts and latency, hostile/revocation/retry matrix.
- Day 7: review demo, deployment, documentation, public repo, website, X and video. Record only implemented results. If required integration or tests remain blocked, mark the submission incomplete; do not claim full scope.
**Scope protection:** defer money/asset redemption, VC interoperability, mobile, dashboards beyond basic issuer/evidence operations and custom cryptography. Independent third-party production adoption is a stretch outcome, not a blocker to proving SDK independence with a separate host. Start external outreach on day one.

## 18. Commercial model and pilots
**ICP #1:** BNB DAO/community portal with >500 active members and recurring access; business buyer = treasury manager/product lead; pain = wallet-tracking concerns and gate operator support overhead.
**ICP #2:** Web3 developer platform with recurring gated APIs; buyer = CTO/developer relations; pain = identity tracking and shared credential abuse.
**ICP #3:** Membership/compliance middleware requiring privacy-sensitive status checks, but must prove added utility beyond W3C caching, not claim official identity verification.

**Pilot design:** recruit 3 ecosystem teams, ask for their current gate stack and actual monthly verification volume, willingness to install SDK, budget owner, current privacy leakage and user impact. Offer time-limited no-cost integration with opt-in measurements. No invented LOIs.
**Pricing hypothesis (test, not commitment):** free developer tier up to modest verification volume; $49-$199 per tenant/month for dashboard, SLAs and SDK integrations, higher enterprise pricing for audit/deployment/support; do not charge per needless network call. Estimate per verification Nym latency + infrastructure cost and compare with standard status-list baseline.
**Adoption gate:** >=2 external teams run the embed SDK; >=1 offers a paid pilot or signs design-partner terms; >=90% holder completion in a supervised sample; proof of measurable incremental privacy not merely 'Nym installed'.
**North-star metric:** monthly privacy-protected successful access sessions in external applications, not page views or total issued credentials. Guardrail: no routing bypasses and reasonable p95, disclosed.

## 19. Deployment evidence, judging and definition of done
**HackQuest Nym rubric:** traffic coverage 30%; routing report 25%; end-to-end BNB flow 25%; BNB integration 20%. Mandatory report: outbound inventory, direct vs Nym source IP, bypass test, >=3 real flow latency comparisons. Out of scope per hackathon: grid trading, MEV-sensitive swaps, bulk uploads, B402 facilitator traffic, onchain address privacy.

**Submission:** real code repository; public deployed app website; X introduction post; video pitch; tracked onchain transactions, routing report and limitations linked in repo. Deadline currently Jan 15, 2027 as displayed on official event page; timezone on submission UI must be rechecked immediately before submitting.

**Ship gate (product requirements):** clean clone; verified BNB root AND one-use action transactions; valid member and revoked/nonmember differentiated; stable nullifier across root rotation; whole-group snapshot with no holder lookup; actual protected content access and redemption via Nym; strict F1–F6 coverage, at least three real direct/mix latency comparisons, reproducible masked-IP/bypass evidence and separate-origin SDK installation; tested failure and recovery. A real third-party integration is stronger commercial evidence and pursued early, but a truly independent package-only host is the minimum. A failed gate is incomplete, even if a narrower hackathon demo can still be submitted. No invented evidence.
**Rubric mapping:** 30% network coverage maps to F1–F6 and complete outbound inventory. 25% routing report maps to source-IP comparison, per-flow measurements, bypass tests and reproducibility. 25% end-to-end BNB maps to registry and verified one-use ActionGate with revoke/replay/rotation demonstration. 20% stack integration maps to actual BSC contracts, verifier, RPC, receipt and SDK integration. No numerical winning score is assigned. Onchain address privacy is expressly outside this track; action's value is authorization and BNB enforcement, while Nym protects request routes.

## 20. Critical decision log and unresolved research
| Decision | Current status | Needed evidence |
| --- | --- | --- |
| Name Saesame | provisional | trademark, naming conflicts, domain and handle clearance before brand investment |
| Proof framework | proposed Semaphore-compatible | pinned version, onchain BSC verifier, licensing/security review |
| Revocation | epoch group root | onchain update and revoked-member rejection receipt |
| W3C interoperability | optional | chosen VC cryptosuite/status list compliance tests |
| Network privacy | verified at tool/doc capability level | actual browser Nym routing and traces in this app |
| Cloud runtime | Vercel + Cloudflare + Claude Code; Render backend only by approval | account and network compatibility tests |
| User data | fictional pilot | privacy notice and actual retention policy |
| Commercial demand | unvalidated | 3 real interviews and installed partner SDK |
| Production assurance | none | external audits and operating procedures |

## 21. Public primary references (URLs; accessed 21 Dec 2026)
1. BNB Privacy Hackathon: https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon
2. Nym Developer Overview: https://nym.com/docs/developers
3. Nym Routing Report: https://nym.com/docs/developers/routing-report
4. Nym Exit Security: https://nym.com/docs/developers/exit-security
5. Nym TypeScript SDK: https://nym.com/docs/developers/typescript
6. Nym `mixFetch` demo: https://nym.com/docs/developers/demos/railgun
7. BNB JSON-RPC: https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/
8. BSC wallet/testnet: https://docs.bnbchain.org/bnb-smart-chain/developers/wallet-configuration/
9. BSC faucet: https://www.bnbchain.org/en/testnet-faucet
10. W3C Bitstring Status List v1.0: https://www.w3.org/TR/vc-bitstring-status-list/
11. W3C VC Data Model v2.0: https://www.w3.org/TR/vc-data-model-2.0/
12. Claude Code cloud: https://code.claude.com/docs/en/claude-code-on-the-web
13. Claude Code settings: https://code.claude.com/docs/en/settings
14. Sub Rosa (benchmark for proof, documentation and auditable lifecycles): https://github.com/karagozemin/Sub-Rosa
15. Existing private credential alternative (VeilPass): https://dev.to/irham3/private-wallet-login-on-stellar-with-noir-verify-a-rule-without-seeing-the-address-1ee1
16. winsznx public repository / approach: https://github.com/winsznx/custos
17. Semaphore v4 proofs (scope, message and group): https://docs.semaphore.pse.dev/guides/proofs
18. Semaphore contracts (historical roots and nullifier checks): https://docs.semaphore.pse.dev/technical-reference/contracts
19. Semaphore groups (local tree and membership proof): https://docs.semaphore.pse.dev/guides/groups
20. Nym-bsc competition entry, self-reported 28 successful flows: https://www.hackquest.io/projects/nym-bsc-BSC-RPC-over-the-Nym-mixnet


## 22. Final operating principle
**Privacy is a measurable contract, not a design adjective.** Saesame succeeds only when the integrated app verifies real eligibility, cannot replay an authorization, respects root revocation, routes each claimed protected network flow through actual Nym infrastructure, recovers safely from failure, can be embedded by another developer and shows the limitations an adversary can exploit. Its strongest launch story is the reusable proof-and-routing primitive; its strongest commercial metric is a real external application using it repeatedly.
