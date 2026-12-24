# Quickstart

A page on your own site that opens a group's content for its members, and nothing more.

```bash
npm install
npm run dev        # http://localhost:5173
```

1. In the organiser pages, ask for your web site under **Web sites** (`http://localhost:5173` works while you build). The owner of the service approves it.
2. Make a group and tick your site. A group that exists already cannot get a new one.
3. Join the group, download the backup of your card, and use it here.

Everything is in `src/main.ts`. `vercel.json` holds the security policy: the service and the BNB node are left out of `connect-src` on purpose, so the browser itself refuses a request that does not go through Nym. For your own service, set the `VITE_SAESAME_…` values named in `src/config.ts`.

Testnet only. Not independently audited.
