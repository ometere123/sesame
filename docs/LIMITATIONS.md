# Limitations

## Security advisory: login linkability in releases before protocol 2

`@saesame/sdk` 0.1.0 to 0.2.1, and the hosted service before this change, built the login scope only from
values the service chose. A service that repeated a challenge received the same nullifier twice and could
link those logins to one member. It could not learn which member from that, redemptions were not affected,
and there is no evidence the hosted service ever did it: it generates a random nonce per challenge. Upgrade
to 0.3.0. The service now refuses older clients with `CLIENT_UPGRADE_REQUIRED`.

## Privacy

- Anonymity is only as large as the group. Demo gates have 20 members, 19 of them fictional.
- The issuer knows which commitment belongs to whom. Redemption times are public on chain.
- One tunnel serves a visit, so its login, reads, claims and Telegram pass share a mixnet exit and arrive close together. The service can tell they were one visit, though not whose.
- Loading the site, the circuit files, the Nym topology lookup and the gateway connection are ordinary connections that reveal the visitor's address to those hosts.
- The page policy does not cover navigation or DNS. It allows WebSockets to any host on port 9001, because Nym gateways have no fixed names. A gateway on another port cannot be used; the page gives it up and tries another. Browser extensions are outside the page's control.
- The service deletes what would tie a card to a wallet or a Telegram account, but its database keeps a history: whoever has the Cloudflare account can restore an earlier minute (Cloudflare keeps up to 30 days, 7 on the free plan) and compare two moments. Neither table says who belongs to whom, but in a quiet minute one new row in each would.
- "Once per credential" is not "once per person".
- The service stores which invitation let in which commitment. It holds no names: those are encrypted in the organiser's browser, and are lost if the passphrase is.
- A membership ends when the hourly job has removed it on chain, not at the minute it runs out. The job handles three groups per run. End dates are not public, but everybody can see that places in a group became empty.
- **Telegram door.** People in the chat see each other's Telegram accounts, and Telegram sees everybody's address: it does not use Nym. The service keeps no link between a card and an account, but it sees the proof and then the account, and in a small group anybody can guess from the time. Somebody removed from the group keeps their place in the chat until the next monthly check.
- The bot has to be an administrator of the chat, and Telegram sends an administrator every message. The service reads its own commands and drops the rest without storing it.
- **Joining with a wallet.** The service sees the wallet and the card together once. It keeps keyed hashes and no address, but it has to be trusted to do so, and whoever has its database and its signing key can test a known address. The wallet's maker sees that it was opened on this site; that connection does not use Nym.
- One card per wallet is not one card per person. The same tokens can move to another wallet and bring another card. What a wallet holds is checked when it joins and when it renews, not in between.
- Redemption receipts are sealed under the credential secret (HKDF, AES-256-GCM). They are readable to page code while the credential is unlocked, and the guided demo keeps its throwaway secrets in `sessionStorage` for the life of the tab.

## Reliability and performance

- A Nym tunnel can be built through a gateway that then carries nothing; automated runs hit this several times. Each new tunnel is checked with one request, and a dead one is closed with a request to reload. Each load uses a new Nym identity, so a reload is not tied to the same gateway. The check cannot prevent a gateway failing later, and a random gateway may again be a bad one.
- In the latest benchmark a round trip through the mixnet took 0.5 to 1.6 seconds at the median and up to 4.9 seconds at the 95th percentile. Of 120 first connections in new browsers on CI machines, 110 came up: half within 13.8 seconds, 95 in 100 within 21.3, the slowest after 41.7. Ten did not come up; the page then reloads itself and tries again, at most twice.
- The service runs on the Cloudflare **Workers Free** plan (10 ms of CPU per request). Some routes use more: creating a demo gate has a median of 55 ms, revocation 17 ms, and others exceed 10 ms in the tail (`evidence/public/worker-cpu.json`). None of 250 measured requests failed under eight concurrent journeys, but Cloudflare can stop a Worker that exceeds the limit persistently (error 1102). The smallest remedy is Workers Paid, from US$5 a month, which needs the owner's approval.
- Public demo sessions need a few seconds of proof of work on a phone and are limited to 10 a minute, 60 an hour and 200 a day, across all visitors. A burst beyond that is refused until the window ends. Reviewers with a pass use a separate reserve of 100 a day.
- Holders are anonymous and share mixnet exits, so capacity cannot be divided per person. Proof of work makes a flood cost something; it does not stop an attacker with enough computing power from filling one gate's minute (600 challenges, 150 redemptions).
- Enrolment is limited to 120 valid invitations a minute per gate.
- The relayer's chain calls go through relays on Vercel that each hold a Nym tunnel. The Worker turns to the next one when one fails; with a single relay configured there is none to turn to. If all are down, new gates, redemptions and removals wait; logins and reads do not depend on them. A relay keeps a used tunnel open for a minute after each call. A new one is built after that: the tunnel takes 5 to 9 seconds and its first call about 20 seconds more.
- A step that writes to the chain (a new gate, a redemption, a removal) takes tens of seconds. In the last live run (commit 33054bf) redemption took 23 to 33 seconds and removal 30 to 38 seconds as the journeys saw them; an earlier run that met a failing exit gateway needed 96 seconds for its first one.
- Gas sponsoring through MegaFuel is built and tested against a stand-in, and is switched off: it needs a funded policy. It would not be free gas, only paid by the policy. New groups are never offered to it, because their two transactions go out together.
- The relayer has a fixed testnet gas budget, shared by all its keys. When it is spent, new gates, updates and redemptions are refused. The owner's console warns before that.
- Claims that arrive together are sent together, so their order on chain says nothing about who asked first, and which key sent one is public. At most 150 claims may wait at once over all gates; more are refused until some are final.

## Joining with a wallet

- Tested with real token contracts and a contract wallet on a local chain, and with a stand-in for a browser wallet. No wallet product was tried.
- Only wallets that inject themselves into the page work. A phone needs the wallet's own browser.
- Contract wallets work once they are deployed. Signatures for one that is not deployed yet (ERC-6492) are refused.
- A card that was lost cannot be replaced with the same wallet. The organiser has to send an invitation.

## Telegram door

- Tested against a stand-in for the Bot API, not yet against Telegram. Switched off on the hosted service, and so is joining with a wallet, which no wallet product has been tried with.
- One card lets in one account a month. That is not one person: somebody with two cards can bring two accounts.
- An account that the bot let in, that left, and that an administrator then added by hand still counts as let in by the bot.
- An organiser who disconnects a chat leaves everybody in it. If it is connected again, the bot no longer knows whom it had let in and will not remove them.
- About 25 reminders or 6 removals are sent every five minutes over all chats.

## The demo

- The guided demo makes a group per visitor, so it takes at most 10 a minute, 60 an hour and 200 a day. When it has no place left it says so, and a note can still be opened with a shared, public card. Reviewer passes have 100 places a day of their own.

## Questions

- The service holds the answers until a question closes and could read them. It cannot change one or say whose it is.
- A member can show others how they voted, so buying or forcing votes is not prevented.
- One vote per card, not per person. In a small group the time of a vote can give a member away, and with a unanimous result everybody knows what everybody answered.
- If more members are added than there are votes, the last ones cannot vote. The number is fixed when the group is made.
- `ReadersChoice`, the example contract, counts one vote per group for every group of the library's issuer, practice groups included. Somebody who makes several can vote several times. It shows how a contract checks a proof and is not a poll.

## Browsers and phones

- The application's own tests pass in Chromium, Firefox and WebKit builds on Linux, with the Nym driver replaced, and every public page fits windows of 320 to 430 pixels. That is not Safari, and not a phone: nothing was run on a physical one.
- Runs over the real mixnet were made in Chromium only.

## Scope

- BNB testnet only. No independent audit of the contracts or the service.
- No third party has integrated the SDK yet; the separate consumer application is first-party, and its server accepts the visitor's own practice gate.
- Groups are limited to 1,024 members.
- An organiser's own web site has to be allowed by the owner, who can only judge it by eye. The audience is not an origin check: requests through the mixnet carry no `Origin` header, so other software can name any allowed site. A proof made for one site is still useless at another.
- The guided setup was tested against a pretend Cloudflare account and offline with the real tool, not on a new account.
- Several organisers share one deployment and one issuer key. Roles are enforced by the service, not by the contracts: on chain every group has the same issuer, and whoever holds the deployment's keys can change any of them.
- An access key is a bearer secret. Whoever has it can act in that role until it is replaced or suspended.
- The frontend host is trusted to serve the code you run.
- Contract source is verified on Sourcify. Whether BscScan shows it on its own source tab has not been checked.

## Differences from the plan

| Plan | Built |
| --- | --- |
| Node 24 | Node 22 |
| Cloudflare Cron Triggers | cron-job.org, because the account's triggers belong to other projects |
| Supabase and Render fallbacks | Not built; D1 and R2 were sufficient |
| `packages/storage` adapter layer | Storage is used directly in `apps/api` |
| Issuer signs each enrolment commitment | The issuer's key signs gate operations on chain |
