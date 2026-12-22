# Field Library: an application built on @saesame/sdk

A small members' library on its own origin, with its own server, that admits members without
learning who they are. It uses the published [`@saesame/sdk`](https://www.npmjs.com/package/@saesame/sdk)
package from npm and nothing else from the Saesame repository: no workspace aliases, no shared
database, no private imports.

It is a first-party reference integration written by the Saesame authors, not third-party adoption.
Its members, publications and events are invented.

Deployed at <https://saesame-consumer.vercel.app>. BNB Smart Chain testnet only.

## What a visitor does

| Page | What happens |
| --- | --- |
| `#/join` | A library card: a secret made in the browser and a practice gate recorded on BNB testnet, or a saved card file opened with its passphrase. A reviewer link (`#pass=…`) uses capacity kept for reviewers |
| `#/shelf`, `#/read/<id>` | A zero-knowledge membership proof becomes a five-minute grant; each text is fetched against it and put away when it ends |
| `#/desk` | This application's own server (`api/desk.ts`) verifies the grant: signature, audience, expiry, gate, scope, and the issuer, membership list and policy on the finalized chain |
| `#/events` | One place per card, enforced by the deployed ActionGate contract; a second attempt is refused |
| `#/card` | Membership state, receipts, an encrypted card file or a locked copy kept on the device, withdrawal of a practice card |
| `#/technology` | Refusals you can run yourself, what went through the mixnet and what did not |

The publications are not in this application. They are held by the gate service, which grants them
to this origin alone.

## Run it

```bash
npm install
npm run build
```

The practice gates accept the origin `https://saesame-consumer.vercel.app`, so proofs are accepted
only there. To run your own copy, create a gate that lists your origin, then change `src/config.ts`
and the `connect-src` paths in `vercel.json`.

## The parts to copy

| File | What to take from it |
| --- | --- |
| `src/saesame.ts` | One strict transport and one client, shared by every page and by calls to your own server |
| `src/actions.ts` | Prove, read, redeem and recover. A claim is stored before it is sent; a lost answer is retried with the same claim |
| `src/vault.ts` | Keeping a secret across a reload encrypted with a key the browser will not export |
| `api/desk.ts` | Accepting a grant on your server: pin the issuer, the grant key and your gate, and read the chain |
| `vercel.json` | A security policy that leaves every protected origin out of `connect-src` |

A real application pins the gate identifier it sells access to. This one accepts the visitor's own
practice gate, which anyone can create, so admission here demonstrates the mechanism and guards
nothing of value.

## What is not protected

Loading the page and its circuit files, the Nym topology lookup and the connection to the Nym entry
gateway show your IP address to those parties. The circuit files are asked for as the page opens, so
that asking for them does not say when a card is used. Small groups and timing can narrow who acted. The
card kept across a reload is encrypted against reading of storage, not against script running in
the page.

## Checks

The live journey (`tests/e2e/consumer.ts` in the Saesame repository) drives the deployed application
over the real Nym mixnet. `pnpm test:library` there runs the application against a real Worker,
real contracts on a local chain and real proofs, with only the Nym driver replaced; it covers
navigation, recovery, refusals, reviewer passes, layout and accessibility, and is not mixnet
evidence.
