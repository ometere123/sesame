---
title: React and Next.js
group: Guides
order: 11
summary: A hook and component that connect, prove and read, safely under server rendering.
---
## One hook

This file is type-checked against the SDK on every build.

<!-- include: examples/react-gate.tsx -->

Pass it the holder's secret, which you get from `openCredential` (a backup and passphrase) or `newHolderSecret` during enrolment. Keep the secret in memory; store only what `sealCredential` returns.

## Next.js App Router

- Use it from a `'use client'` component. Server components may render the frame around it, never the protected data.
- Do not call the gate service from a route handler, server action or `getServerSideProps` on the holder's behalf. Your server would be making the request, and it knows the holder.
- Serve `semaphore-10.wasm` and `semaphore-10.zkey` from `public/artifacts/`.
- Set the policy from [CSP and CORS](/developers/csp-and-cors) in `proxy.ts`.
- Turn off prefetching on links into protected areas with `prefetch={false}`.

## Share one tunnel

Building a tunnel takes several seconds. Keep one client for the tab, in a context provider, rather than one per component. The Saesame application does this in `apps/web/src/lib/runtime.tsx`.

## The bundle

The Nym client is a large WebAssembly chunk, about 6 MB compressed. The dynamic `import()` above keeps it out of your first load.
