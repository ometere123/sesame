# Security review and fixes

An internal review. Saesame has **not** been independently audited.

Four of the findings below were reported by an outside reading of the source at commit `fab775b` and
confirmed in the code. The membership race was suspected there and confirmed by reproducing it. The rest
came out of the review that followed. Each fix has a test in `tests/integration` or the package tests.

## Findings

| # | Severity | Finding | Fix | Shown by |
| --- | --- | --- | --- | --- |
| 1 | High | **Logins could be linked.** The login scope held only values the service chose, so a service repeating a challenge got the same nullifier twice. | 32 random bytes from the holder's client in the scope and message (login protocol 2). Older clients are refused. Redemption encodings are unchanged. | `proofs-onchain.test.ts`, `security.test.ts`, `sdk.test.ts` (server that replays a challenge) |
| 2 | Medium | **The public demo could be used up** before reviewers arrived; its quota was one shared counter. | Proof of work on the public lane; single-use passes into reserved capacity and reserved relayer budget. | `security.test.ts`, demo capacity |
| 3 | Medium | **Invalid requests consumed a gate's capacity.** Per-gate buckets were charged before any check. | Validity first; a free allowance, then proof of work; no shared verification bucket, three attempts per challenge. | `security.test.ts`, abuse of shared capacity |
| 4 | Medium | **An invitation could be spent without enrolling anyone**: it was marked used before the member was written. | Claim and insert in one D1 transaction; a repeated identical request succeeds. | `security.test.ts`, invitations |
| 5 | High | **Two membership updates could both be queued.** Reproduced before the fix: two publications both returned 202, one transaction was rejected, and every holder of the gate got `SNAPSHOT_DIGEST_MISMATCH`. A refused revocation could leave a member marked revoked while still admitted on chain. | One guarded transaction per update, a unique index on pending updates, snapshot files named by content, anchored epochs never rewritten. | `concurrency.test.ts` |
| 6 | Low | Two creations of one gate name could overwrite each other's first snapshot and content. | Same single-transaction approach; content files named by digest. | `concurrency.test.ts` |
| 7 | Low | After its lease expired, a relayer worker could broadcast a transaction it had failed to record. | It broadcasts only what it recorded. | `concurrency.test.ts`, duplicate delivery |
| 8 | Low | One demo session could use up the status-check allowance shared by all sessions. | The allowance is per session. | By construction |
| 9 | Low | Concurrent content edits by an issuer could delete the file the record pointed to. | Every write gets a new file name. | By construction |
| 10 | Low | A tab opening at the same moment as another could delete the other's new Nym store. | Stores are listed before locks are read. | `nym-transport` unit test |

## Later findings

Found while building the parts added since the security release, and then attacking them. The fixes are on the same branch as those parts and are not deployed yet.

| # | Severity | Finding | Fix | Shown by |
| --- | --- | --- | --- | --- |
| 11 | Medium | **The page policy let an injected script open a socket to any host**, as `wss:` had no limit. | Sockets only to port 9001, which gateways use and the service and chain node do not. | `web.local.ts`, a socket to the service is refused; `pnpm test:routing` after release |
| 12 | Low | Claims of one group ran one at a time, so one slow claim held up everybody, and a relayer pass that was cut off kept its key for 45 seconds. | Claims run side by side; changes to the group keep their place; a key is free again after 15 seconds. | `claims.test.ts` |
| 13 | Low | A demo report downloaded after a reload had lost its transactions, so nothing in it could be checked. | They are kept with the demo session. | `web.local.ts` |

### What was attacked

| Target | Tried | Result |
| --- | --- | --- |
| Roles and ownership | Every registered route with every role; another organiser's groups, helpers and logs; suspended and replaced keys; limits reached by requests sent together; a group moved between organisers | Another's group answers exactly like one that does not exist. A test fails for any route it does not know. `roles.test.ts` |
| Claims at once | 25 members of one group over up to three keys; more claims than tickets; a removal or pause in between; lost broadcasts; a stolen lease; an empty key; a spent budget; both relays down | No nonce used twice, no ticket too many, no direct route. `claims.test.ts` |
| Telegram door | Forged, unsigned and repeated updates; stolen, raced, replaced, expired and last month's passes; proofs for another door, month or pass; Telegram, the chain or a right missing at removal time | One card, one account, one month; nobody removed while something is down. `door.test.ts` |
| Joining with a wallet | A signature used again, late, or for another card, group, site or wallet; a thief's signature; a balance not yet final; two cards at once | Refused. `wallet.test.ts` |
| Approved sites | A site nobody approved, one approved for another organiser, a withdrawn one with a grant still open, a group handed over | Refused at the next request. `websites.test.ts` |
| Links between a member and what they do | Every table searched for a Telegram account, a wallet address and a name; row order and times compared; proofs of one card for login, claim and door compared | Nothing found in the tables. Two things remain and are written down in [LIMITATIONS.md](LIMITATIONS.md): requests of one visit share an exit, and the database's history can be compared minute by minute by whoever has the Cloudflare account |

## Who is affected by finding 1

The hosted service before protocol 2, and `@saesame/sdk` 0.1.0 (never published), 0.2.0 and 0.2.1.
Exploiting it needed a service that deliberately repeated challenge values; the hosted service generated a
random nonce each time. It would have shown that two logins came from one member, not which member.
Redemption one-use was never affected. Fixed in 0.3.0.

## Design decisions

- **Holder randomness is not a client identifier.** It is chosen for one proof, never stored by the service
  or the SDK, and unrelated to the previous one. Tests check that it is absent from stored rows.
- **Redemption scopes stay deterministic** (chain, contract, gate, action). Randomising them would break
  one-use.
- **Admission without identity.** Nothing looks at an address, device or wallet, and a shared Nym exit is
  never treated as a person. Proof of work is computed in the holder's browser; no third-party challenge
  service is contacted. Cost: about half a second on a laptop for a busy gate and one to a few seconds for a
  public demo session, more on a slow phone.
- **Judge passes** are 256-bit, single-use, stored hashed, expire, travel in the URL fragment and then only
  inside the request. A pass admits one practice session: it grants no administration and can spend no more
  than one session's gas.

## What this does not solve

- A flood that pays for its proof of work can fill a gate's minute, or use up the public demo's hour.
- A flood of any kind can exhaust the Cloudflare Workers Free daily request and database write allowances;
  only a paid plan or a network-level filter changes that, and a filter would see addresses of Nym exits,
  not holders.
- The issuer, the web host and anyone with the administration token keep the powers described in the
  [threat model](THREAT_MODEL.md).

## Also reviewed, without change

Encrypted credential storage and receipt sealing; EIP-712 and hash domain tags; atomic challenge
consumption; canonical field elements for commitments and nullifiers; exact-root checks after rotation and
revocation; snapshot hash and root verification by the client; no direct fallback when the tunnel is down
(`pnpm test:routing`); constant-time comparison of administration, scheduler and session tokens; queue
messages carry nothing about what is waiting and the database decides what to do; relayer gas is capped by budget.

## Dependencies

`pnpm audit` and `npm audit` (example consumer), run after the changes below. Before: 4 high, 1 moderate,
1 low.

| Package | Advisory | Path | Reachable here? | Action |
| --- | --- | --- | --- | --- |
| `ws` 8.17.1 | GHSA-58qx-3vcg-4xpx, GHSA-96hv-2xvq-fx4p, GHSA-37g9-w4hg-h9qr | `@semaphore-protocol/*` → `ethers` | No: no WebSocket provider is created, and browsers use the native socket | Overridden to 8.23.1 |
| `underscore` 1.13.6 | GHSA-qpx9-hpmf-5gmw | `@zk-kit/artifacts` → `circomkit` → `circom_tester` → `snarkjs` → `bfj` → `jsonpath` | No: circuit test tooling, not called | Overridden to 1.13.8 |
| `snarkjs` 0.5.0 | GHSA-xp5g-jhg3-3rg2 | `circomkit` → `circom_tester` | No: proofs use `snarkjs` 0.7.5 | Overridden to 0.7.5 |
| `esbuild` 0.27.7 | GHSA-g7r4-m6w7-qqqr (low) | `tsup` (build of the SDK) | No: affects its development server on Windows, which is not used | Left; `tsup` does not yet accept the fixed release |

The overrides apply to this repository and the example consumer. A package cannot override its users'
dependencies, so an application installing `@saesame/sdk` receives what `@semaphore-protocol` pins until
those packages update; copy the `overrides` block from `examples/external-host/package.json` to clear it.
