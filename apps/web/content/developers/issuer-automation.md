---
title: Automate an issuer
group: Guides
order: 12
summary: Invite, publish and revoke from your own operator tool.
---
<!-- include: examples/issuer-admin.ts -->

`publish` and `revoke` return as soon as the operation is queued. Poll `listOperations` until it is `confirmed` before telling members. While one update is pending for a gate, further ones return `UPDATE_IN_PROGRESS`.
