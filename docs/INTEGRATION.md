# Integration

The developer portal is the maintained reference: https://saesame.vercel.app/developers

| Task | Page |
| --- | --- |
| First login | [Quickstart](https://saesame.vercel.app/developers/quickstart) |
| Every setting | [Configuration](https://saesame.vercel.app/developers/configuration) |
| Gates and audiences | [Gate configuration](https://saesame.vercel.app/developers/gate-configuration) |
| Page policy | [CSP and CORS](https://saesame.vercel.app/developers/csp-and-cors) |
| React and Next.js | [Guide](https://saesame.vercel.app/developers/react-and-nextjs) |
| Content and your own API | [Protect a resource](https://saesame.vercel.app/developers/protected-resources) |
| One-use actions | [Redemption](https://saesame.vercel.app/developers/redemption) |

## Install

```bash
npm install @saesame/sdk
```

Published at [npmjs.com/package/@saesame/sdk](https://www.npmjs.com/package/@saesame/sdk) (0.4.1, testnet; 0.5.0 is prepared, not published). Versions 0.2.1 and earlier let a service link a member's logins: upgrade.

Copy the two circuit files from the package's `artifacts/` folder to your static hosting.

## Independent consumer

`examples/external-host` is a separate application on its own origin (https://saesame-consumer.vercel.app) with its own server function. It installs the SDK from npm, imports nothing from the monorepo and has its own policy. It covers a private practice membership, a protected read, server-side grant verification, one-use redemption, refusal of a stranger, a repeat claim and a withdrawn member, and failure without a tunnel. It is first-party, not adoption. `pnpm test:external-sdk --registry` repeats the installation outside the repository; without the flag it tests the package built from the working tree.

It is run by the same team. No third party has integrated the SDK yet.

## Using your own origin

An organiser asks for the origin under **Web sites** in the console, the owner allows it, and the organiser names it when making a gate. `examples/quickstart` is a complete page to start from; `pnpm test:quickstart` proves the path on an origin of its own, with a local service and a stand-in for Nym. No outside origin has been approved on the hosted service yet.

Origins in `APP_ALLOWED_ORIGINS` are open to every gate. To run your own service, see [Deployment](DEPLOY.md).
