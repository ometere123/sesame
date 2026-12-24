---
title: Security model
group: Security
order: 20
summary: Trust assumptions and the invariants the system enforces.
---
## Who you have to trust

| Party | Trusted for | Not trusted for |
| --- | --- | --- |
| Issuer | Deciding eligibility honestly | Learning which member acted |
| Gate service | Availability, and enforcing login access | The root, the policy, or your identity |
| Relayer | Submitting in reasonable time | Changing what you redeem |
| Mixnet relay | Carrying the relayer's chain calls | Deciding access, or changing a signed transaction |
| BNB testnet validators | Finality and contract execution | Privacy: chain data is public |
| The web host | Serving the published application code | Protected data |

The web host is the largest remaining assumption: you run the code it sends.

## Invariants

- A proof is accepted only against the **current finalized root** of the gate, with chain identity and contract bytecode checked. If the chain cannot be read, access stays closed.
- A login challenge is consumed **at most once**, atomically, and can be tried at most three times.
- Two logins never share a nullifier, unless the holder's own software repeats its randomness.
- A membership update is written whole or not at all, and only one per gate is pending at a time.
- An access grant names no person, is bound to one application origin, lasts five minutes and is rechecked against the current epoch on every read.
- A credential redeems an action **at most once**, enforced by the contract, across root changes.
- Claims of one gate go out together; a change to the gate waits for them and they for it. Signed bytes are stored before broadcast, and each relayer key hands out its own nonces under a lease.
- No protected holder request leaves except through the Nym transport.

## Data the service keeps

Gate policies, commitments, invitation hashes, snapshots, one-time challenges (deleted after expiry), shared per-gate rate counters, and relayed operations. No names, e-mail addresses, wallets or client addresses, and no request logs. Proof points exist only while a redemption is pending.

## Scheduled work is not an authority

Background jobs rebroadcast transactions, compare stored snapshots with the chain and delete expired rows. No access decision relies on them.

See also the [threat model](/docs/threat-model).
