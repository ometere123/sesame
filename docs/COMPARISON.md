# Compared with a wallet gate and a cached status list

One member logs in twice and reads one protected page, three ways. A value **links** the member if it is sent in both logins and in none of another member's. Run it with `pnpm compare`; the result is `evidence/public/comparison.json`.

| | Wallet gate | Signed credential, cached status list | Saesame |
| --- | --- | --- | --- |
| Values linking two logins | `address` | `credential`, `sub`, `statusListIndex` | none |
| Address the verifier sees | Holder's own | Holder's own | A Nym exit (routing benchmark) |
| Hosts the holder contacts | 1 | 1 | 2 (service and BNB RPC) |
| Requests per login | 3 | 2 | 8 |
| Compute per login, no network | about 2 ms | under 1 ms | about 400 ms |
| Gate setup | under 0.1 s | under 0.1 s | under 1 s on a local chain; longer on testnet, which waits for finality |
| Holder steps | have a wallet, connect, sign | obtain a credential, present it | accept an invitation, connect to Nym, prove |
| Revocation | edit the allowlist | set a bit; verifiers refresh | publish a new root on chain |

## Reading it honestly

- The improvement is in the first two rows. Everything else is a cost. Through Nym each request takes about one to three seconds at the median, and a first access in the recorded live journey took a few tens of seconds.
- The baselines are minimal in-process implementations written for this comparison. They are not third-party products.
- The status-list baseline presents a plain signed credential. Formats with selective disclosure or unlinkable signatures could remove its repeated values; none was built or measured. The status list itself already hides which entry a verifier is checking, which Saesame does not improve on.
- The measurement covers values sent by the holder. It does not cover timing, traffic volume or browser fingerprint, which can link any of the three.
- Holder steps are counted from the design, not from a user study.
