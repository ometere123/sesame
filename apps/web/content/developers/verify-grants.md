---
title: Verify grants on your server
group: Guides
order: 15
summary: Protect your own API with a Saesame access grant.
---
If your application has its own backend, the browser can present the grant to it. Your server checks the signature and audience, and that the gate has not moved on.

<!-- include: examples/verify-grant.ts -->

Get `currentEpoch` from the `GateRegistry` contract's `getGate`, at finalized state. Pin `publicKey` in your configuration from `capabilityKey` in the health response.

A grant proves membership, not identity. Do not use it to build a session that follows a person across visits, which would undo what the proof provides.
