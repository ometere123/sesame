# Field Library: an independent host application

A small application, on its own origin, that uses the `@saesame/sdk` package and nothing else from
the Saesame repository: no workspace aliases, no shared database, no private imports.

It installs the published package, [`@saesame/sdk`](https://www.npmjs.com/package/@saesame/sdk), from npm.
`pnpm test:external-sdk --registry` at the repository root repeats that in a clean directory.

```bash
npm install
npm run dev
```

It reads a gate whose policy lists this application's origin. Deployed at
<https://saesame-consumer.vercel.app>. Its security policy is in `vercel.json`.
