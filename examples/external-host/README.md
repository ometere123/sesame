# Field Library: an independent host application

A small application, on its own origin, that uses the published `@saesame/sdk` and nothing else from
the Saesame repository: no workspace aliases, no shared database, no private imports.

```bash
npm install
npm run dev
```

It reads a gate whose policy lists this application's origin. Deployed at
<https://saesame-consumer.vercel.app>. Its security policy is in `vercel.json`.
