# Approved exceptions

The project rules in [CLAUDE.md](../CLAUDE.md) stand. The owner approved the exceptions below, each for one feature. Nothing else follows from them.

## 1. Several organisers per deployment

**Rule it departs from.** The service was planned with one issuer and one administration token.

**What was built.** The owner can add organisers, and organisers can add helpers. The roles live in the service. The contracts did not change and still know one issuer.

**Invariants.** Every issuer route checks the role and, where it names a group, whose group it is. Another organiser's group is indistinguishable from one that does not exist. Keys are random, shown once and stored as hashes. A suspension counts from the next request. Every administrative action is recorded with who took it.

**Threats.** A leaked key, an organiser reaching for another's groups, an organiser spending the shared gas budget. See the [threat model](THREAT_MODEL.md).

**Events.** `audit_log(at, actor, action, gate_id, detail)`. `actor` is `owner`, the id of an organiser or helper, or `service` for scheduled work. Visits and claims are not in it.

**Failure and recovery.** Replace a key to recover from a lost or leaked one. Suspend to stop somebody at once. The owner can move a group to another organiser.

**Limitation people are told about.** Whoever runs the service can change every group on it, because one signing key serves them all.

**Tests.** `tests/integration/roles.test.ts`, `tests/integration/membership.test.ts`, `tests/e2e/console.local.ts`.
