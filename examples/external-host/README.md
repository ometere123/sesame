# Field Library: an application built on @saesame/sdk

A small members' library on its own origin, with its own server, that admits members without
learning who they are. It uses the published [`@saesame/sdk`](https://www.npmjs.com/package/@saesame/sdk)
package from npm and nothing else from the Saesame repository: no workspace aliases, no shared
database, no private imports.

It is a reference integration written by the Saesame authors, not third-party adoption.

Deployed at <https://saesame-consumer.vercel.app>. BNB Smart Chain testnet only.

## What it shows

| Step on the page | What happens |
| --- | --- |
| Connect | Builds a Nym mixnet tunnel and checks that it carries a request |
| Get a membership | A secret made in the browser, in a private practice gate; or your own backup file |
| Open the members' reading | A zero-knowledge membership proof, exchanged for a five-minute grant |
| Check in at the desk | This application's own server (`api/desk.ts`) verifies the grant and the on-chain epoch |
| Claim the one-time ticket | One redemption per member recorded on chain; the second is refused |
| What gets refused | A stranger, and a member after withdrawal (including the grant they still hold) |
| If the mixnet is not there | Direct requests are refused by the security policy; without a tunnel nothing is sent |

## Run it

```bash
npm install
npm run build
```

The demo gates accept the origin `https://saesame-consumer.vercel.app`, so proofs are accepted only
there. To run your own copy, create a gate that lists your origin, then change `src/config.ts` and the
`connect-src` paths in `vercel.json`.

## The parts to copy

- `src/main.ts`: one strict transport shared by the SDK and the application's own server calls.
- `api/desk.ts`: accept a grant on your server. Pin the issuer, the grant key and your gate.
- `vercel.json`: a security policy that leaves every protected origin out of `connect-src`.

A real application pins the gate identifier it sells access to. This one accepts the visitor's own
practice gate, which anyone can create, so admission here demonstrates the mechanism and guards
nothing of value.

## What is not protected

Loading the page and its circuit files, the Nym topology lookup and the connection to the Nym entry
gateway show your IP address to those parties. Small groups and timing can narrow who acted.
