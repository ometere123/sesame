---
title: Proofs and nullifiers
group: Concepts
order: 12
summary: What a proof shows, and how scope and message bind it.
---
Saesame uses the Semaphore v4 Groth16 circuit and its audited Solidity verifier. It does not define its own cryptography.

A proof shows: *I know a secret whose commitment is a leaf of the tree with this root*, and it carries two bound values.

- The **scope** determines the nullifier. One secret and one scope always give the same nullifier.
- The **message** is signed into the proof. Changing it breaks the proof.

## Login

Scope and message are hashes over the chain, registry, gate, epoch, root, challenge identifier, nonce, audience and expiry. Because each challenge is new, **each login has a new nullifier**: two logins by the same person cannot be linked through the proof.

The service recomputes both values itself, so a proof cannot be moved to another gate, application or challenge. It then calls the verifier contract and consumes the challenge in one atomic update, so a proof cannot be replayed.

## Redemption

The scope covers the chain, contract, gate and action, and deliberately **excludes** epoch, root and challenge. The same credential therefore gives the same nullifier for an action forever, and the contract refuses the second attempt. The message binds the current epoch and root, the ticket commitment and the deadline.

## Where proofs are made

In your browser, from circuit files served by the application itself. Their SHA-256 hashes are pinned in the SDK and checked before use. Proofs are never logged; a pending redemption payload is kept only until its transaction is final, then deleted.
