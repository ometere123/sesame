---
title: Configuration reference
group: Get started
order: 4
summary: Every setting of the client, the transport and a self-hosted service.
---
## Holder client

`createSaesameClient` takes everything it trusts from you. None of it is fetched from the service.

| Field | Required | Meaning |
| --- | --- | --- |
| `transport` | Yes | The strict Nym transport. Every request goes through it. |
| `apiUrl` | Yes | Base URL of the gate service. Its origin must be on the transport allowlist. |
| `rpcUrl` | Yes | BNB testnet JSON-RPC endpoint, also on the allowlist. |
| `contracts.registry`, `contracts.actionGate` | Yes | Deployed contract addresses. |
| `audience` | Yes | Your application's origin, as listed in the gate policy. |
| `trustedIssuers` | Yes | Issuer addresses you accept. A gate from anyone else is refused. |
| `loadArtifacts` | Yes | Returns the circuit files. Their SHA-256 is checked before use. |
| `onStep` | No | Flow, label, duration and error code of each protected step. |

## Transport

| Field | Default | Meaning |
| --- | --- | --- |
| `allowedOrigins` | None, required | Exact HTTPS origins. Anything else throws before it is sent. |
| `iprMaxAttempts` | 10 | Mixnet exits to try before giving up. The Nym client's own default is 5. |
| `iprAttemptTimeoutMs` | 15000 | How long one exit may take to answer. The Nym client's own default is 6000. |
| `connectTimeoutMs` | 180000 | Limit for building the tunnel. By default it is every exit attempt plus 30 seconds to register with a gateway, and follows the two settings above. |
| `probeUrl` | None | Fetched once through a new tunnel; `connect` succeeds only if it answers. Set it: a gateway can come up and carry nothing. |
| `probeTimeoutMs` | 20000 | Limit for that fetch. |
| `requestTimeoutMs` | 60000 | Limit for one request. |
| `maxResponseBytes` | 524288 | Larger responses are refused. |
| `preferredIpr` | Chosen by Nym | Pin a particular exit. |
| `onEvent` | None | Traffic by origin and status only, never paths or bodies. |
| `driver` | Nym | Replaces the mixnet client, for tests only. |

There is no option that enables a direct connection. Only GET and POST are sent, redirects are refused, and the headers `cookie`, `referer`, `origin` and `x-forwarded-for` cannot be set.

## The testnet deployment

| Setting | Value |
| --- | --- |
| `apiUrl` | `https://saesame-api.delealufejoel.workers.dev` |
| `rpcUrl` | `https://bsc-testnet-rpc.publicnode.com` |
| `contracts.registry` | `0x74055543c6feb299eec7a2c9e730eddf72d7eba8` |
| `contracts.actionGate` | `0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1` |
| `trustedIssuers` | `0xC27F0982e0F170412BCE0884D08012bf6b5a05F0` |
| Chain | BNB Smart Chain testnet, id 97 |

## Self-hosted service variables

`pnpm selfhost` creates the resources, secrets and settings below. See [Deployment](https://github.com/ometere123/sesame/blob/main/docs/DEPLOY.md).

| Variable | Meaning |
| --- | --- |
| `BSC_TESTNET_RPC_URL` | RPC the service reads finalized state from. |
| `GATE_REGISTRY_ADDRESS`, `ACTION_GATE_ADDRESS`, `SEMAPHORE_VERIFIER_ADDRESS` | Deployed contracts. |
| `CONTRACT_CODE_HASHES` | Expected runtime code hashes. A mismatch closes access. |
| `APP_ALLOWED_ORIGINS` | Comma-separated application origins that every gate may name as an audience. Organisers ask for others, see [gates and audiences](/developers/gate-configuration). |
| `LIBRARY_ORIGIN` | Optional. Practice publications of the reference library application are granted to this origin only. |
| `RELAYER_MAX_GAS_BUDGET_WEI` | Total all relayer keys together may ever spend. |
| `RELAYER_RPC_ROUTE` | `mixnet` sends the relayer's chain calls through the Nym relays. `direct` is for a local chain. |
| `RELAY_URL` | One or more Nym relays, separated by commas, tried in turn. Each must be yours: it receives `RELAY_TOKEN`. |
| `SCHEDULER_DRIVER` | Who calls the scheduled jobs. Reported in `/v1/health` only. |

Secrets, set in the provider and never in the repository:

| Secret | Content |
| --- | --- |
| `RELAYER_PRIVATE_KEY` | A testnet wallet that only pays for gate operations. |
| `RELAYER_PRIVATE_KEY_2` to `_4` | Optional further wallets that send side by side. Every relay must list their addresses. |
| `RELAY_TOKEN` | What the Worker shows the relays. They hold only its digest. |
| `ISSUER_SIGNING_KEY` | The key whose address owns your gates. |
| `CAPABILITY_SIGNING_PRIVATE_KEY` | Ed25519 private JWK that signs access grants. |
| `ADMIN_AUTH_SECRET` | SHA-256, in hex, of the administration token. |
| `SCHEDULER_AUTH_TOKEN` | Bearer token the scheduler sends. |
