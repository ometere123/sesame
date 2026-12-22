# Threat model

Saesame has not been independently audited. This table is the design claim and what remains after it.

| Threat | Defence | What remains | Shown by |
| --- | --- | --- | --- |
| Verifier tries to learn which member logged in | The proof reveals only membership. No wallet, account or stable identifier is sent. Grants carry no subject. | Small groups, timing, browser fingerprint | Integration: claims in a grant; no member linkage in verification tables |
| Verifier serves one person a different group | Snapshot must match the hash and root anchored on chain; same bytes for all | An issuer can publish a tiny group. The count is visible. | Integration: identical bytes; SDK refuses mismatches |
| Network observer links holder to service | Protected requests use Nym or are refused | The entry gateway and your provider see that you use Nym; a global observer is out of scope | Routing report |
| Entry gateway links one person's visits | New Nym identity and store on every page load | The gateway still sees your address while connected | Transport unit test |
| Code makes a direct request | One transport, lint rules, and a `connect-src` that omits the service and RPC; no `strict-dynamic` | Navigation, DNS and WebSockets are not covered by the policy; extensions are outside the page | `pnpm test:routing` |
| Replayed or altered proof | One-time challenge consumed atomically; message binds origin, gate, epoch, root; redemption binds ticket, action, chain | A stolen grant works for up to five minutes | Integration and Foundry |
| Revoked member keeps access | Exact current root; grants carry the epoch and are rechecked on each read | Takes effect when the transaction is final. Content already read cannot be recalled. | Integration and live journey |
| Second redemption | Scope excludes epoch, root and challenge; unique index and contract record | A newly issued credential is a new nullifier: once per credential, not per person | Integration, Foundry, live journey |
| Alias of a commitment or nullifier (value plus the field order) | Canonical field elements are required at every entry point; the verifier rejects out-of-field public values | None known | Integration |
| Relayer alters or duplicates a redemption | Proof binds ticket and action; stored signed transaction is resent, never replaced | The relayer can delay or refuse | Integration: lost broadcast |
| Service lies about a redemption | The holder reads the ticket from the contract | Login is enforced by the service and is not recorded on chain | SDK `isTicketOnChain` |
| Frontend host serves altered code | Public source; circuit files pinned by hash in the SDK | You trust the host for the page you load. The largest remaining assumption. | |
| A relying party accepts a grant for a gate it does not sell | The relying party pins issuer, grant key, audience and gate, and reads the current epoch on chain | The reference consumer accepts the visitor's own practice gate, so it guards nothing of value | Live consumer journey |
| Compromised issuer key | Only the issuer address can change its gates; holders pin trusted issuers | It can admit or revoke anyone in its own gates | Foundry: issuer-only |
| Administration token theft | Only its hash is stored; kept in memory in the console; rotate by replacing the hash | Full control of the service's issuer operations until rotated | Integration: refusals |
| Abuse of anonymous routes | Limits per gate and per service, never per address; demo has a daily cap and cannot spend the reserved budget | Someone can exhaust a minute's or a day's allowance | |
| Device lost or compromised | Secret encrypted at rest with a passphrase | Receipts are sealed under the credential secret; a compromised browser defeats everything once it is unlocked | |

## Claims made and not made

Made: supported holder requests to the service and BNB RPC go through Nym or are refused; membership is verified without a wallet address or stable identifier in the proof flow; the root and policy are authenticated against BNB testnet.

Not made: full anonymity; that the issuer cannot identify anyone; that every network request is hidden; that nothing is visible on chain; any identity or KYC assurance.
