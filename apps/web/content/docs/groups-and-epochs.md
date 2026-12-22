---
title: Groups, roots and epochs
group: Concepts
order: 11
summary: How membership is published, anchored and changed.
---
A gate's members form a Merkle tree of commitments (Semaphore's LeanIMT, circuit depth 10, up to 1,024 leaves).

## Snapshot

Each epoch has one snapshot: a canonical JSON document listing every leaf in insertion order, with the chain, registry, gate and epoch. Every holder downloads the identical bytes. There is no endpoint that looks up a single member, because asking it would identify you.

## Anchor

The `GateRegistry` contract stores, per gate: issuer, epoch, root, snapshot hash, policy hash and a pause flag. The browser reads these itself from finalized state and rejects a snapshot or policy whose hash differs, or a snapshot that rebuilds a different root.

This is what stops the service from showing one holder a special group to mark them.

## Epochs

Every change publishes a new epoch. The contract requires the expected previous root and epoch, so two concurrent updates cannot both succeed. Verification demands the **exact current root**: there is no window in which an older one is still accepted.

Root history is emitted as events, so revocations can be audited.
