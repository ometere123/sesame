# @saesame/sdk

Private, recurring access for web applications: a holder proves membership of an issuer-approved
group with a zero-knowledge proof made in the browser, and every protected request goes through the
[Nym](https://nym.com) mixnet or is not made at all. Membership roots and one-use redemptions live on
**BNB Smart Chain testnet (chain 97)**.

> **Security: use 0.3.0 or later.** Versions 0.2.1 and earlier let a service link a member's logins by
> repeating a challenge. Since 0.3.0 your client adds its own randomness to every proof. See the changelog.

> Testnet release. Not independently audited. Do not use it to protect anything of value.

## Install

```bash
npm install @saesame/sdk
```

It is an ES module with TypeScript declarations. Proving and the transport run in a browser: the Nym
client uses WebAssembly and a worker. Errors, types and the encryption helpers also load in Node 22.

## Host the circuit files

Copy `node_modules/@saesame/sdk/artifacts/semaphore-10.{wasm,zkey}` to your static hosting. Their
SHA-256 hashes are pinned in the package and checked before use.

## Use

```ts
import { createPrivacyTransport, createSaesameClient, openCredential } from '@saesame/sdk';

const API = 'https://saesame-api.delealufejoel.workers.dev';
const RPC = 'https://bsc-testnet-rpc.publicnode.com';

const client = createSaesameClient({
  // probeUrl: a new tunnel is used only after one request has been answered through it
  transport: createPrivacyTransport({ allowedOrigins: [API, RPC], probeUrl: `${API}/v1/health` }),
  apiUrl: API,
  rpcUrl: RPC,
  contracts: {
    registry: '0x74055543c6feb299eec7a2c9e730eddf72d7eba8',
    actionGate: '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1'
  },
  audience: location.origin, // allowed by the service and listed in the gate policy
  trustedIssuers: ['0xC27F0982e0F170412BCE0884D08012bf6b5a05F0'],
  loadArtifacts: async () => ({ wasm: await file('/semaphore-10.wasm'), zkey: await file('/semaphore-10.zkey') })
});

client.prepare(); // when the page loads: asking your host for the circuit later would time the proof
await client.connect(); // builds the Nym tunnel
const secret = await openCredential(backupFileText, passphrase);
const access = await client.proveAccess({ gateId, secret });
const page = await client.fetchResource(access, access.resources[0].id); // plain text

async function file(path: string) {
  return new Uint8Array(await (await fetch(path)).arrayBuffer()); // your own public static file
}
```

## API

| Call | Does |
| --- | --- |
| `prepare()` | Fetches and checks the circuit files ahead of any proof |
| `connect()` / `disconnect()` | Opens or closes the Nym tunnel |
| `readGate(gateId)` / `getPolicy(gateId)` | Root and hashes from the chain; policy checked against them |
| `proveAccess({ gateId, secret })` | Local membership proof with fresh randomness of your own, exchanged for a five-minute grant |
| `fetchResource(access, id)` | Reads protected content |
| `claimTicket({ gateId, actionId, secret, onPrepared })` | One-use redemption through the relayer |
| `prepareClaim(...)` / `submitClaim(claim)` | The same in two steps, so the claim can be saved first |
| `getRedemptionStatus(claim)` / `isTicketOnChain(claim)` | Status, and independent confirmation |
| `enroll({ invite, secret })` | Joins a group with an invitation |
| `joinWithWallet(...)` | Joins a group that asks for a BNB testnet balance; you pass the signing function |
| `checkMembership({ gateId, commitment })` | Whether a card is in the group, and how many are |
| `followClaim(claim, { onChange })` | Reports a claim as sent, on chain and final |
| `openDoor(...)` | A one-time pass for the group's Telegram chat, once a month |
| `presentMembership(...)` | A proof your own server checks with `@saesame/sdk/verify` |
| `presentToContract(...)` | A proof for a contract built on `SaesameGated` |
| `nymRpcTransport(transport, rpcUrl)` | A viem transport through the mixnet, with `client.chain` ready made |
| `sealCredential(secret, passphrase)` / `openCredential` | Encrypted credential backup |
| `sealRecord(secret, value)` / `openRecord` | Encrypts claims and ticket secrets kept between visits |
| `client.status` | `idle`, `connecting`, `ready`, `degraded`, `failed` or `closed` |

A `closed` tunnel cannot be rebuilt in the same page: reload to get another gateway.

Errors are `SaesameError` or `TransportError`, each with a stable `code`. Every failure means nothing
was granted. There is no fallback to a direct request.

## Run groups

`createIssuerClient({ transport, apiUrl, adminToken })` creates groups, invites, publishes, removes and renews.
What a key may do depends on whether it belongs to the owner, an organiser or a helper. To use your own web
site as an audience, call `requestWebsite(origin)`; the owner of the service allows it.

## Verify without the service

```ts
import { createSaesameVerifier } from '@saesame/sdk/verify';

const verifier = createSaesameVerifier({
  rpcUrl: RPC,
  contracts: { registry: '0x74055543c6feb299eec7a2c9e730eddf72d7eba8', verifier: '0x00e1e9621b390e9c72262f83546c021af9eb525d' },
  audience: 'https://your-app.example',
  trustedIssuers: [ISSUER]
});
const request = verifier.createRequest(gateId); // send to the member, keep a copy
// in the member's browser: await client.presentMembership({ gateId, secret, request })
await verifier.verify(presentation, { request }); // throws unless a current member made it
```

For contracts, inherit `@saesame/sdk/solidity/SaesameGated.sol` (also install `@semaphore-protocol/contracts@4.14.5`,
which it imports) and prove with `presentToContract`.
Both check the current root on BNB testnet; neither asks the gate service.

## Content Security Policy

Leave your service and RPC out of `connect-src`, so the browser refuses a direct request even if code
tries one:

```
connect-src 'self' https://validator.nymtech.net https://*.nymtech.net wss://*:9001;
worker-src 'self' blob:;
script-src 'self' 'wasm-unsafe-eval';
```

## What is not protected

Loading your site and these files, the Nym topology lookup and the connection to the Nym entry
gateway reveal the user's IP address to those parties. Small groups and timing can narrow who acted.

Full documentation: <https://saesame.vercel.app/developers> · Source:
<https://github.com/ometere123/sesame> · MIT licence.
