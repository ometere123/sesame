---
title: Protect a resource
group: Guides
order: 13
summary: Publish a document behind a gate, or protect your own API with a grant.
---
## A document served by Saesame

Declare it when creating the gate. It is readable only with a grant whose audience is on the document's list, while the gate's epoch is unchanged and the gate is open.

```ts
const access = await client.proveAccess({ gateId, secret });
const view = await client.fetchResource(access, access.resources[0]!.id);
element.textContent = view.body; // text, never innerHTML
```

The text can be replaced later with `updateResource`; its identifier, title and audiences are part of the anchored policy.

There is no public URL for a document. A request without a grant gets `UNAUTHORIZED`, and a browser navigation cannot attach one.

## Your own API

Send the grant to your backend and verify it there, as shown in [verify grants on your server](/developers/verify-grants). Two rules keep the privacy property:

1. Send it through the transport, with your API's origin in `allowedOrigins` and left out of `connect-src`. A normal `fetch` would tie the grant to the holder's address.
2. Do not set a cookie or create an account from it. That would link every later visit to this proof.

```ts
const transport = createPrivacyTransport({ allowedOrigins: [API, RPC, MY_API], probeUrl: `${API}/v1/health` });
await transport.connect();
const response = await transport.privacyFetch(`${MY_API}/members/report`, {
  headers: { authorization: `Bearer ${access.capability}` }
});
```

Pass this same transport to `createSaesameClient` so one tunnel serves both.

## What Saesame does not protect

A member who can read a document can copy it and pass it on. The gate controls who gets it from you, not what happens afterwards.
