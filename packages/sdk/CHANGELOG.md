# Changelog

## 0.2.1

- A new Nym identity for every page load, with earlier stores deleted. Before, the browser kept one identity and gateway: an entry gateway could link visits, and a gateway that carried nothing was chosen again after every reload.

## 0.2.0

First release on npm.

- `sealRecord` / `openRecord`: encrypt claims and other values under the holder secret.
- Transport state `degraded` after an unanswered request; `connect()` then sends the probe again.
- `probeUrl` / `probeTimeoutMs`: a new tunnel is reported ready only after a request is answered.

## 0.1.0

Not published to a registry. Distributed only as a packed tarball with the example consumer.
