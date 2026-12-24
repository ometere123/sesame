---
title: Verify without the service
group: Concepts
order: 15
summary: Check a membership proof on your own server, or inside your own contract, against BNB testnet.
---
The gate service is a convenience. The membership root is on BNB testnet and the proof verifier is a deployed contract, so an application can decide for itself who is a member.

## On your server

The member's browser builds a proof with `client.presentMembership`. Your server checks it with `@saesame/sdk/verify`, which reads the current root from `GateRegistry` and asks the deployed Semaphore verifier. The gate service is not called.

```ts
import { createSaesameVerifier } from '@saesame/sdk/verify';

const verifier = createSaesameVerifier({
  rpcUrl: 'https://bsc-testnet-rpc.publicnode.com',
  contracts: { registry: REGISTRY, verifier: SEMAPHORE_VERIFIER },
  audience: 'https://your-app.example',
  trustedIssuers: [ISSUER]
});

const request = verifier.createRequest(gateId); // send to the member, keep a copy
// member: await client.presentMembership({ gateId, secret, request })
const member = await verifier.verify(presentation, { request }); // throws if not a current member
```

Delete the request after one `verify` call, and the proof cannot be shown twice. The result names no one: the nullifier is new for every proof.

This runs on your server, so your server's RPC requests are its own traffic and do not use the mixnet.

## In your contract

Inherit `SaesameGated` and say which gates you accept. Each member can then act once per action, checked against the current root, with no server involved. The Solidity sources ship in the SDK and import Semaphore's interface, so install both:

```bash
npm install @saesame/sdk @semaphore-protocol/contracts@4.14.5
```

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import {ISemaphoreVerifier} from "@semaphore-protocol/contracts/interfaces/ISemaphoreVerifier.sol";
import {ISaesameRegistry} from "@saesame/sdk/solidity/ISaesameRegistry.sol";
import {SaesameGated} from "@saesame/sdk/solidity/SaesameGated.sol";

contract Ballot is SaesameGated {
    bytes32 public constant BALLOT = keccak256("my-app.ballot.v1");
    address public immutable trustedIssuer;
    mapping(uint8 => uint256) public tally;

    constructor(ISaesameRegistry registry, ISemaphoreVerifier verifier, address issuer) SaesameGated(registry, verifier) {
        trustedIssuer = issuer;
    }

    function vote(MemberProof calldata proof, uint8 choice) external {
        _useMembership(proof, BALLOT, bytes32(uint256(choice)));
        tally[choice] += 1;
    }

    function _acceptsGate(bytes32, ISaesameRegistry.Gate memory gate) internal view override returns (bool) {
        return gate.issuer == trustedIssuer;
    }
}
```

The member builds the proof with `client.presentToContract({ gateId, secret, contract, context, payload })`. Whoever sends the transaction can change neither the action nor the choice.

A transaction your member sends from a wallet is linked to that wallet. To keep the member's address off the action, have someone else send it: the proof already fixes what it does.

## Deployed example

[`ReadersChoice`](https://repo.sourcify.dev/97/0x73adb9fc4e14cd0bc928be0f7e27e65c3ea00310) on BNB testnet counts one vote per card and group, so whoever holds cards in several practice groups has several votes. It is an example with invented members, not a poll of anything.

## Chain calls through the mixnet

`nymRpcTransport(transport, rpcUrl)` is a viem transport over the strict Nym transport. Use it with any viem client so that reads, broadcast and receipt polling never leave by another route.
