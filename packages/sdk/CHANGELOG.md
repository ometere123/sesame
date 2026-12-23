# Changelog

## 0.5.0

Works with gate services from the same release. Against an older service, the calls below answer `NOT_FOUND`;
everything 0.4 could do works as before. Upgrading needs no code change.

- **Connecting.** Ten exits are tried, 15 seconds each, and the overall limit follows from both
  (`iprMaxAttempts`, `iprAttemptTimeoutMs`). `prepare()` also loads the Nym client, without contacting Nym.
- **Claims.** A redemption status has a `stage`: `waiting`, `sent`, `on-chain`, `final` or `refused`.
  `client.followClaim` reports each until the end, also for a claim made before the page was closed.
- **Joining.** `client.checkMembership` says whether a card is in the group and how many are, without the
  placeholder of an empty group. `client.joinWithWallet` joins a group that asks for a BNB testnet balance;
  you pass the function that signs, so no wallet library is included.
- **Telegram.** `client.openDoor` proves membership for one month and returns a one-time pass.
- **Organisers.** `createIssuerClient` accepts the key of the owner, an organiser or a helper. New calls for
  organisers, helpers, activity, waiting members, renewals, end dates, web sites, wallet rules, the
  Telegram door and the state of the relayer.
- New error codes, all listed in `ERRORS`.

## 0.4.1

- Documentation only: a contract that inherits `SaesameGated` also needs `@semaphore-protocol/contracts@4.14.5`
  installed, and the README now says so. No code change.

## 0.4.0

- `client.prepare()` fetches and checks the circuit files ahead of time, and `connect()` starts it. Before,
  they were first asked for while proving, so the host of your application could time a member's proof.
  Call `prepare()` when a page that can prove loads.
- `@saesame/sdk/verify`: `createSaesameVerifier` checks a `client.presentMembership` proof against BNB
  testnet without calling the gate service.
- `client.presentToContract` and `@saesame/sdk/solidity/SaesameGated.sol`: let members act once each on
  your own contract.
- `nymRpcTransport`: a viem transport over the strict Nym transport, with no fallback. `client.chain` is
  a viem public client that uses it.
- The circuit files and Solidity sources are exported as `./artifacts/*` and `./solidity/*`.
- Nothing is removed. Upgrading needs no code change.

## 0.3.0 (security release)

**Versions 0.2.1 and earlier let a service link a member's logins. Upgrade.** The login scope was built
only from values the service chose, so a service that issued the same challenge twice received the same
nullifier and learned that both logins came from one member. Redemptions were never affected by this,
and their one-use rule is unchanged.

- Every login proof now includes 32 random bytes chosen by the holder's client, bound into the proof's
  scope and message (login protocol 2). The service cannot set or repeat them.
- Breaking: the service requires protocol 2. Older clients are told `CLIENT_UPGRADE_REQUIRED`.
- Breaking for direct users of the protocol types: `LoginContext` has a new `holderNonce` field.
- A busy service can ask for proof of work (`ADMISSION_REQUIRED`). The client does it and repeats the
  request by itself; `withAdmission` does the same for requests you send yourself.
- New error codes: `CLIENT_UPGRADE_REQUIRED`, `ADMISSION_REQUIRED`, `ALREADY_ENROLLED`, `GATE_FULL`, `PASS_INVALID`.

Upgrading: change the version. Code that only calls the client methods needs no other change.

## 0.2.1

- A new Nym identity for every page load, with earlier stores deleted. Before, the browser kept one identity and gateway: an entry gateway could link visits, and a gateway that carried nothing was chosen again after every reload.

## 0.2.0

First release on npm.

- `sealRecord` / `openRecord`: encrypt claims and other values under the holder secret.
- Transport state `degraded` after an unanswered request; `connect()` then sends the probe again.
- `probeUrl` / `probeTimeoutMs`: a new tunnel is reported ready only after a request is answered.

## 0.1.0

Not published to a registry. Distributed only as a packed tarball with the example consumer.
