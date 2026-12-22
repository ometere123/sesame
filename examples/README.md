# Examples

Each file is type-checked with the repository (`pnpm typecheck`) and quoted as-is by the developer
documentation, so the published snippets cannot drift from code that compiles.

| File | Runs in | What it shows |
| --- | --- | --- |
| `holder-login.ts` | Browser | Connect to Nym, prove membership, read protected content |
| `issuer-admin.ts` | Browser | Invite, publish and revoke |
| `verify-grant.ts` | Server | Accept an access grant on your own API |
| `audit-gate.ts` | Node | Check the served policy and group against the chain |
| `check-ticket.ts` | Node | Confirm a redemption from chain state alone |
