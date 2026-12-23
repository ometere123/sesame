# Threat model

Saesame has not been independently audited. This table is the design claim and what remains after it. Findings and fixes from the internal review are in [SECURITY_REVIEW.md](SECURITY_REVIEW.md).

| Threat | Defence | What remains | Shown by |
| --- | --- | --- | --- |
| Verifier tries to learn which member logged in | The proof reveals only membership. No wallet, account or stable identifier is sent. Grants carry no subject. | Small groups, timing, browser fingerprint | Integration: claims in a grant; no member linkage in verification tables |
| Verifier repeats its challenge to link two logins | The login scope and message include 32 random bytes the holder's client chooses for each proof. The verifier cannot set them. | A modified client could reuse them; a member controls that for themselves only | Integration with real proofs: identical challenge, different nullifiers; SDK against a server that replays a challenge |
| Verifier serves one person a different group | Snapshot must match the hash and root anchored on chain; same bytes for all | An issuer can publish a tiny group. The count is visible. | Integration: identical bytes; SDK refuses mismatches |
| Network observer links holder to service | Protected requests use Nym or are refused | The entry gateway and your provider see that you use Nym; a global observer is out of scope | Routing report |
| Entry gateway links one person's visits | New Nym identity and store on every page load | The gateway still sees your address while connected | Transport unit test |
| Code makes a direct request | One transport, lint rules, and a `connect-src` that omits the service and RPC; no `strict-dynamic` | Navigation and DNS are not covered by the policy, and WebSockets on port 9001 are open to any host; extensions are outside the page | `pnpm test:routing` |
| Replayed or altered proof | One-time challenge consumed atomically; message binds origin, gate, epoch, root and holder randomness; redemption binds ticket, action, chain | A stolen grant works for up to five minutes | Integration and Foundry |
| Revoked member keeps access | Exact current root; grants carry the epoch and are rechecked on each read | Takes effect when the transaction is final. Content already read cannot be recalled. | Integration and live journey |
| Second redemption | Scope excludes epoch, root and challenge; unique index and contract record | A newly issued credential is a new nullifier: once per credential, not per person | Integration, Foundry, live journey |
| Alias of a commitment or nullifier (value plus the field order) | Canonical field elements are required at every entry point; the verifier rejects out-of-field public values | None known | Integration |
| A relay is replaced or lies | Only addresses the owner configured are used; each accepts only the listed keys' calls to these contracts | A relay sees calls and signed transactions, which become public, and can misreport progress. It cannot grant access | Relay unit tests; holder reads `ticketOf` |
| Many claims at once exhaust nonces or overspend | One lease and one nonce sequence per key; the budget is checked where the transaction is stored | Claims beyond 150 waiting are refused | Integration: ten at once over two keys, shared budget, lost lease |
| Relayer alters or duplicates a redemption | Proof binds ticket and action; stored signed transaction is resent, never replaced | The relayer can delay or refuse | Integration: lost broadcast |
| Service lies about a redemption | The holder reads the ticket from the contract | Login is enforced by the service and is not recorded on chain | SDK `isTicketOnChain` |
| Frontend host serves altered code | Public source; circuit files pinned by hash in the SDK | You trust the host for the page you load. The largest remaining assumption. | |
| A relying party accepts a grant for a gate it does not sell | The relying party pins issuer, grant key, audience and gate, and reads the current epoch on chain | The reference consumer accepts the visitor's own practice gate, so it guards nothing of value | Live consumer journey |
| Compromised issuer key | Only the issuer address can change its gates; holders pin trusted issuers | It can admit or revoke anyone in its own gates | Foundry: issuer-only |
| An organiser reaches for another's group, or a helper for more than inviting | Every issuer route names the caller's role and checks that the group is theirs; another's group answers `NOT_FOUND` | Roles are kept by the service. The contracts see one issuer | Integration: every role against every route, and every group route against another organiser |
| An access key leaks | Random, shown once, stored as a hash, replaceable; a suspension counts from the next request and covers the organiser's helpers | Whatever was done before that, which the activity log lists | Integration: suspended and replaced keys |
| An organiser uses up what the service pays for | Limits on groups, publications a day and claim capacity, checked in the statement that queues the work | Claims themselves are paid from the shared budget | Integration: limits, also under concurrency |
| Names of members reach the service | Encrypted in the browser with a passphrase; the service knows a random number per invitation | A weak passphrase on a stolen file | Browser test: no name in storage, request or database |
| Somebody claims the placeholder of an empty group | It is a hash of the group's address, so no secret for it is known; enrolling it is refused | None known | Integration |
| An end date gives away when somebody joined | Rounded to the end of a UTC day, given to the holder and the organiser only, absent from the public snapshot | Everybody sees which places became empty in which update | Integration: snapshot bytes |
| Administration token theft | Only its hash is stored; kept in memory in the console; rotate by replacing the hash | Full control of the service's issuer operations and organisers until rotated | Integration: refusals |
| Flood of anonymous requests against one gate | Invalid requests are refused before any capacity is counted; a free lane, then proof of work; three proof checks per challenge. Never by address or device | A flood that pays for its work can fill a gate's minute. Holders retry in the next one | Integration: floods, junk proofs, replayed puzzles |
| Public demo used up before reviewers arrive | Proof of work and hourly and daily caps on the public lane; single-use passes into reserved capacity and reserved relayer budget | The public lane can still be used up by someone who pays for it | Integration: exhausted public quota, reserved lane still open |
| Invitation consumed without enrolment, or used twice | Claiming it and adding the member are one database transaction | None known | Integration: forced write failure; concurrent use |
| Two membership updates at once leave database, snapshot and chain disagreeing | One guarded transaction per update, a unique index on pending updates, content-named snapshot files | A refused caller has to retry | Integration: concurrent publications, revocations and creations |
| Device lost or compromised | Secret encrypted at rest with a passphrase | Receipts are sealed under the credential secret; a compromised browser defeats everything once it is unlocked | |

## Claims made and not made

Made: supported holder requests to the service and BNB RPC go through Nym or are refused; membership is verified without a wallet address or stable identifier in the proof flow; the root and policy are authenticated against BNB testnet.

Not made: full anonymity; that the issuer cannot identify anyone; that every network request is hidden; that nothing is visible on chain; any identity or KYC assurance.
