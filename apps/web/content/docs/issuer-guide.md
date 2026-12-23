---
title: Organiser guide
group: Start here
order: 3
summary: Make a group, invite people, let them in, renew, remove and pause.
---
The [organiser pages](/issuer) run groups on this service. You sign in with an access key. It is kept in the memory of the tab and never stored, so you enter it again after a reload.

> This is a testnet service with no monetary value. One signing key serves every group on it, so whoever runs the service can change any group. Run your own copy if that is not acceptable.

## Who can do what

| | Owner of the service | Organiser | Helper |
| --- | --- | --- | --- |
| Groups they see | All | Their own | Those they were given |
| Invite people, see how many wait | Yes | Yes | Yes |
| Make a group, let people in, remove, renew, pause, edit | Yes | Yes | No |
| Add and suspend helpers | Their own | Their own | No |
| Add, limit and suspend organisers, hand a group over | Yes | No | No |
| See network fees and the service-wide log | Yes | No | No |

An access key is random, shown once and stored only as a fingerprint. If it is lost or leaked, replace it: the old one stops working at once. A suspension counts from the next request, and suspending an organiser stops their helpers too. Somebody else’s group looks to you as if it did not exist.

Organisers have limits on the number of groups, on changes per day and on the total places in their benefits, because every change costs the service a network fee.

## Make a group

Give it a name, say who it is for, and add the text only members can read. Optionally add a benefit each member can claim once, with a number of places and a closing date. You can also ask one question with two to eight answers: each member answers once, nobody, you included, is shown a count before it closes, and then everyone can check it. Allow at least as many votes as the group will have members. The name, the description, the web sites, the benefits and the question are fixed on BNB testnet and cannot change. People read the description before they join, so say honestly who decides.

A group can start with nobody in it. The network accepts no empty list, so the service puts one labelled placeholder in it. Nobody holds a secret for it, and it is in no count of members.

## Invite people

1. Create a link for each person. It works once, for as long as you choose, up to 30 days.
2. Send it over a channel you already trust. Whoever opens it first can use it.
3. Decide how long the membership lasts, or that it has no end.

The invitation is behind the `#` of the link, so it is not sent to the web host, and the page removes it from the address bar once it has read it.

### Let wallets in

On the page of a group, **Joining with a wallet** lets people join without an invitation if their wallet holds at least so much tBNB, or so much of one token on BNB testnet (ERC-20, ERC-721 or ERC-1155). You get one link to share with everybody.

Each wallet brings one card. You see that a card came with a wallet, not which wallet. You still let people in with **Publish**. What a wallet holds is checked when it joins and when it renews, so give these memberships an end if it should stay true. The same tokens can move to another wallet and bring another card: do not rely on this where one place per person matters.

### Private names

You can write down who each link is for. The names are encrypted in your browser with a passphrase and are never sent to the service, which knows people only by a random number. To use them in another browser, download the encrypted file and add it there. If you forget the passphrase, the names are gone; the group is not affected.

### Use the group on your own web site

Ask for your site under **Web sites**. Whoever runs the service looks at it and allows it or not. Then make the group and tick the site: a group’s sites cannot be changed later. The person who builds the site starts from the [quickstart](/developers/quickstart).

## Let people in

People who used their link are waiting. **Members** shows how many, with one **Publish** button. It lets all of them in and writes the new member list to BNB testnet. Their page notices by itself.

Publish in batches where you can. If one person is let in at a time, anybody watching the network can tell when each of them joined.

## Renew and remove

A membership with an end stops at the end of that day in UTC. An hourly job then removes ended cards, all of a group’s at once and three groups at a time, so it can take some hours when many groups end on the same day. End dates are never in the public member list. Renew counts from today. Somebody already removed goes back to waiting.

Removing somebody has no grace period. Everybody’s open sessions end when the new list is final, and members simply show again that they are in. A claim already made stays made.

## Pause

A paused group opens nothing and accepts no claim until you resume it.

## Connect a Telegram group

If the service has a bot, the page of your group offers **Connect a Telegram group**. Add the bot with the link you get, or post the line shown there as an administrator. The bot needs two rights: to invite people and to ban them. Make the Telegram group private, or anybody can walk past the bot.

Members then show that they belong, without saying who they are, and get a pass for one Telegram account and one month. When a month is over the bot reminds people, waits seven days and removes those who did not renew. It removes only accounts it let in itself, and never administrators. If you remove somebody’s card here, their account can stay until that next check; you can remove it in Telegram yourself.

You and everybody in the Telegram group see the accounts. As an administrator the bot is sent the messages written there; it reads its own commands and stores nothing else.

## What you learn, and what you do not

You see public card numbers, which link each card used, how many people are in and how many claims were made. You do not see which member visited or claimed, and the service does not know either. A small group hides people poorly: with few members, the time of a visit can be enough to guess.
