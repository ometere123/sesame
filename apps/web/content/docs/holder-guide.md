---
title: Holder guide
group: Start here
order: 2
summary: Create a credential, enrol, prove eligibility, redeem and recover.
---
You need a modern browser. You do not need a wallet, an account or an e-mail address.

## 1. Create your credential

On [Credential](/credentials), choose a passphrase of at least eight characters. A random 32-byte secret is generated on your device and stored there encrypted. **Download the backup file.** Nobody can recover a lost secret, including the issuer.

## 2. Connect to Nym

Press **Connect to Nym**. In recorded runs building the mixnet tunnel took 5 to 15 seconds; a gateway that answers slowly can take up to 3 minutes, and the first request through it is the slowest. If a gateway does not work, the page reloads itself to try another, at most twice. Until the tunnel is ready every protected step is disabled.

## 3. Enrol

An issuer gives you a single-use invitation, valid for 24 hours. On [Get started](/onboarding), paste it to send your public commitment to the issuer. Enrolment does tell the issuer that the person holding this invitation now holds this commitment. It becomes usable after the issuer publishes the next group.

## 4. Prove eligibility

On [Verify eligibility](/verify), enter the gate identifier and read the gate. Your browser reads the root from the chain, downloads the whole group, and builds a proof locally. A successful proof grants access for five minutes, in that tab only.

## 5. Redeem a one-use ticket

On [Redeem on chain](/redeem), choose an action. Each credential can redeem each action once, permanently, even after the group changes. Your receipt holds a **ticket secret**: whoever can show it can show that the ticket is theirs, so keep it private.

## Recovering and leaving

- **New device:** restore the backup file on [Credential](/credentials).
- **Forgot the passphrase:** the backup cannot be opened. Ask the issuer to revoke the old commitment and invite you again.
- **Lost or stolen device:** ask the issuer to revoke your commitment.
- **Remove everything:** [Settings and recovery](/settings) erases the credential, receipts and recent gates from this browser.
