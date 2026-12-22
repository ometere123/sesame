---
title: Credentials
group: Concepts
order: 10
summary: The holder secret, its commitment and the encrypted backup.
---
A credential is a random 32-byte secret used as a [Semaphore](https://docs.semaphore.pse.dev) identity.

| Value | Who sees it | Purpose |
| --- | --- | --- |
| Secret | Only your browser | Needed to build proofs |
| Commitment | The issuer, and anyone who reads the group | Your leaf in the membership tree |
| Nullifier | The service, and the chain for redemptions | Detects reuse within one scope |

## At rest

The secret is encrypted with AES-256-GCM under a key derived from your passphrase with PBKDF2-SHA-256 (600,000 iterations), using the browser's WebCrypto. The same format is used for the backup file. The commitment is stored in clear so that you can tell backups apart, and is authenticated with the ciphertext.

The decrypted secret lives in memory only while the tab is unlocked.

## What a credential is not

It is not proof of who you are. It proves that someone who holds a secret admitted by this issuer is present. Sharing the secret shares the membership.
