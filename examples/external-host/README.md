# Field Library: an independent host application

A small application, on its own origin, that uses the `@saesame/sdk` package and nothing else from
the Saesame repository: no workspace aliases, no shared database, no private imports.

The package is not on npm yet, so `vendor/` holds the tarball produced by `pnpm pack`.
`pnpm test:external-sdk` at the repository root rebuilds it and installs it in a clean directory.

```bash
npm install
npm run dev
```

It reads a gate whose policy lists this application's origin. Deployed at
<https://saesame-consumer.vercel.app>. Its security policy is in `vercel.json`.
