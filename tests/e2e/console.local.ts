/**
 * The pages for members and organisers in a real browser. See support/web.ts for what is real.
 *
 *   pnpm test:console
 */
import { expect, type Page } from '@playwright/test';
import { join } from 'node:path';
import { parseEther } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { readFileSync } from 'node:fs';
import { JARGON } from '../../apps/web/src/lib/jargon.ts';
import { BOT, fakeTelegram, TOKEN } from '../integration/support/telegram.ts';
import { APP, checks, SHOTS, startWeb } from './support/web.ts';
import { launch, PHONE, PHONE_WIDTHS } from './support/engine.ts';

const telegram = fakeTelegram();
const web = await startWeb({ chainPort: 8983, webPort: 3983, options: { bindings: { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_DOOR: 'on', WALLET_JOINING: 'on' }, outbound: telegram.outbound } });
const { seen } = web;
const slow = { timeout: 60_000 };
const browser = await launch();
const { check, results } = checks(browser);

const connect = async (page: Page) => {
  // A click made before the page's code has loaded does nothing, so it is made again, as a person would.
  await expect(async () => {
    if ((await page.locator('.topbar').textContent())?.includes('Not connected')) {
      await page.getByRole('main').getByRole('button', { name: 'Connect to Nym' }).first().click({ timeout: 5000 });
    }
    await expect(page.locator('.topbar')).not.toContainText('Not connected', { timeout: 3000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.locator('.topbar')).toContainText('Connected and verified', slow);
};
const signIn = async (page: Page, token: string) => {
  await page.getByLabel('Access key').fill(token);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible(slow);
};
/** Moves to another page and waits until it is there. */
const nav = async (page: Page, name: string) => {
  const link = page.locator('nav[aria-label="Console"]').getByRole('link', { name, exact: true });
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'page', slow);
};
/** Every row the service holds, as text. */
const everythingStored = async () => {
  const db = await web.stack.db();
  const tables = (await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).all<{ name: string }>()).results;
  return JSON.stringify(await Promise.all(tables.map(async (t) => (await db.prepare(`SELECT * FROM ${t.name}`).all()).results)));
};
const save = async (page: Page, button: string): Promise<string> => {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
  return readFileSync(await file.path(), 'utf8');
};
/** What a person can read on a page, without addresses and code. */
const read = async (page: Page) => {
  await page.waitForTimeout(400);
  return page.evaluate(() => {
    const copy = document.body.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('code, script, style, .hash, .mono').forEach((e) => e.remove());
    return copy.textContent ?? '';
  });
};
const asFile = (text: string) => ({ name: 'file.json', mimeType: 'application/json', buffer: Buffer.from(text) });

try {
  const context = await web.open(browser);

  await check('a claim shows its three steps and goes on after the page was closed', async () => {
    const first = await context.newPage();
    await first.goto(`${APP}/redeem#gate=${web.demo.gateId}`);
    await connect(first);
    await first.getByRole('button', { name: 'Demo member B' }).click();
    await web.chain.hold();
    await first.getByRole('button', { name: 'Claim', exact: true }).click(slow);
    const claim = first.locator('.claim');
    const steps = (page: Page) => page.locator('.claim__steps li').evaluateAll((all) => all.map((li) => (li as HTMLElement).dataset.state));
    await expect(claim).toBeVisible(slow);
    await web.relay();
    await expect(claim).toHaveAttribute('data-stage', 'sent', slow);
    expect(await steps(first)).toEqual(['done', 'active', 'idle']);
    await first.close();

    // The page is gone. The chain goes on without it.
    await web.chain.block();
    await web.relay();
    const second = await context.newPage();
    await second.goto(`${APP}/redeem`);
    await expect(second.getByText('1 locked ticket')).toBeVisible(slow);
    await connect(second);
    await second.getByRole('button', { name: 'Demo member B' }).click();
    await expect(second.locator('.claim')).toHaveAttribute('data-stage', 'on-chain', slow);
    expect(await steps(second)).toEqual(['done', 'done', 'active']);
    await second.screenshot({ path: join(SHOTS, 'claim-on-chain.png'), fullPage: true });
    await web.chain.release();
    await expect(second.locator('.claim')).toHaveAttribute('data-stage', 'final', slow);
    expect(await steps(second)).toEqual(['done', 'done', 'done']);
    await second.close();
  });

  await check('a demo ticket can be followed after its tab was closed', async () => {
    const tab = await context.newPage();
    await tab.goto(`${APP}/demo`);
    const press = (id: string) => tab.locator(`#step-${id}`).getByRole('button').first().click();
    await press('connect');
    await expect(tab.locator('#step-connect')).toHaveAttribute('data-state', 'ok', slow);
    await press('session');
    await expect(tab.locator('#step-session')).toHaveAttribute('data-state', 'ok', slow);
    await web.chain.hold();
    await press('redeem');
    await expect(tab.locator('#step-redeem .claim')).toBeVisible(slow);
    await web.relay();
    await expect(tab.locator('#step-redeem .claim')).toHaveAttribute('data-stage', 'sent', slow);
    await tab.close();
    await web.chain.release();

    const later = await context.newPage();
    await later.goto(`${APP}/demo`);
    const earlier = later.locator('section', { hasText: 'Your earlier ticket' });
    await expect(earlier.locator('.claim')).toHaveAttribute('data-stage', 'sent', slow);
    const kept = await later.evaluate(() => window.localStorage.getItem('saesame.demo.claim')!);
    expect(JSON.parse(kept).claim).toMatchObject({ ticketSecret: '0x', points: [] });
    await later.locator('#step-connect').getByRole('button').click();
    await expect(earlier.locator('.claim')).toHaveAttribute('data-stage', 'final', slow);
    await later.close();
  });

  await check('the owner sees balance, budget and a warning when an account runs low', async () => {
    const page = await context.newPage();
    await page.goto(`${APP}/issuer`);
    await connect(page);
    await signIn(page, web.stack.adminToken);
    const gas = page.locator('.panel', { has: page.getByRole('heading', { name: 'Network fees' }) });
    await expect(gas).toContainText('claims left', slow);
    await expect(gas).toContainText('tBNB left');
    await expect(gas.locator('.notice')).toHaveCount(0);
    const { relayers } = (await web.stack.call<{ relayers: Array<{ address: string; balanceWei: string }> }>('GET', '/v1/issuer/relayers', { token: web.stack.adminToken })).data;
    const set = (wei: bigint) => web.stack.chain.publicClient.request({ method: 'anvil_setBalance' as never, params: [relayers[0]!.address, `0x${wei.toString(16)}`] as never });
    await set(parseEther('0.001'));
    try {
      await page.getByRole('button', { name: 'Refresh' }).first().click();
      await expect(gas.locator('.notice')).toContainText('The paying account is running low', slow);
      await page.screenshot({ path: join(SHOTS, 'console-gas.png'), fullPage: true });
    } finally {
      await set(BigInt(relayers[0]!.balanceWei));
    }
    await page.close();
  });

  // One organiser, one helper and two members, each in a browser of their own.
  const owner = await context.newPage();
  const organiser = await (await web.open(browser)).newPage();
  const grace = await (await web.open(browser)).newPage();
  const keys = { ada: '', desk: '' };
  let links: string[] = [];
  let card = '';
  let names = '';
  const PASS = 'a long test passphrase';

  await check('the owner adds an organiser and the key is shown once', async () => {
    await owner.goto(`${APP}/issuer/organisers`);
    await connect(owner);
    await signIn(owner, web.stack.adminToken);
    await owner.getByLabel('Name').fill('Ada');
    await owner.getByRole('button', { name: 'Add and show the key' }).click();
    keys.ada = await owner.getByLabel('Access key for Ada').inputValue(slow);
    expect(keys.ada).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await owner.getByRole('button', { name: 'I have copied it' }).click();
    await expect(owner.locator('[data-organiser]')).toContainText('0 of 3');
    expect(await owner.content()).not.toContain(keys.ada);
  });

  await check('an organiser makes a group with nobody in it and invites people by name', async () => {
    await organiser.goto(`${APP}/issuer`);
    await connect(organiser);
    await signIn(organiser, keys.ada);
    await expect(organiser.locator('nav[aria-label="Console"]').getByRole('link', { name: 'Organisers' })).toHaveCount(0);
    await expect(organiser.getByRole('heading', { name: 'Network fees' })).toHaveCount(0);
    await organiser.getByRole('main').getByRole('link', { name: 'New group' }).click();
    await expect(organiser.getByLabel('Fictional members')).toHaveValue('0');
    await organiser.getByLabel('Name', { exact: true }).fill('Harbour reading group');
    await organiser.getByLabel('Who it is for').fill('Members of the Harbour reading group.');
    await organiser.getByLabel('Text', { exact: true }).fill('We meet on the first Tuesday.');
    await organiser.getByLabel('Title').last().fill('Lunch voucher');
    await organiser.getByRole('button', { name: 'Create the group' }).click();
    await expect(organiser.getByText('Your group is on its way')).toBeVisible(slow);
    await organiser.getByRole('link', { name: 'Invite people' }).last().click();
    await expect(organiser.getByRole('heading', { name: 'Nobody is waiting' })).toBeVisible(slow);
    await expect(organiser.getByRole('button', { name: 'Publish' })).toBeDisabled();

    await organiser.getByLabel('Choose a passphrase for the names').fill(PASS);
    await organiser.getByRole('button', { name: 'Start keeping names' }).click();
    await organiser.getByLabel('Who are they for?').fill('Grace from the harbour\nHenry\n');
    await organiser.getByLabel('Membership lasts').selectOption('30');
    await organiser.getByRole('button', { name: 'Create 2 links' }).click();
    const linkFor = (name: string) => organiser.locator('.copyfield', { hasText: name }).locator('input').inputValue(slow);
    links = [await linkFor('Grace from the harbour'), await linkFor('Henry')];
    for (const link of links) expect(link).toMatch(/^https:\/\/[^/]+\/join#gate=0x[0-9a-f]{64}&invite=[A-Za-z0-9_-]{43}$/);
    await organiser.screenshot({ path: join(SHOTS, 'console-invite.png'), fullPage: true });
    await organiser.getByRole('button', { name: 'I have copied them' }).click();
    await expect(organiser.getByText('Invitations nobody has used yet')).toBeVisible(slow);
    const kept = await organiser.evaluate(() => JSON.stringify(window.localStorage));
    expect(kept).toContain('saesame.names');
    expect(kept).not.toMatch(/Grace|Henry|harbour/);
    expect(await everythingStored()).not.toMatch(/Grace|Henry/);
  });

  await check('a member joins from the link only after a backup, and is let in while the page waits', async () => {
    await grace.goto(links[0]!);
    await expect.poll(() => grace.url()).toBe(`${APP}/join`);
    const join1 = grace.getByRole('button', { name: 'Join', exact: true });
    await expect(join1).toBeDisabled();
    await connect(grace);
    await expect(grace.getByText('Nobody is in it yet.')).toBeVisible(slow);
    await expect(grace.getByLabel('The group')).toContainText('Members of the Harbour reading group.');
    await grace.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await grace.getByLabel('Repeat passphrase').fill(PASS);
    await grace.getByRole('button', { name: 'Make my card' }).click();
    await expect(grace.getByText('Card unlocked')).toBeVisible(slow);
    await expect(join1).toBeDisabled();
    await grace.screenshot({ path: join(SHOTS, 'join.png'), fullPage: true });
    card = await save(grace, 'Download encrypted backup');
    await expect(join1).toBeEnabled();
    await join1.click();
    const row = grace.locator('[data-group]');
    await expect(row).toContainText('Waiting for the organiser', slow);
    await expect(row).toContainText('Your membership lasts until');
    const stored = await grace.evaluate(() => JSON.stringify(window.localStorage) + JSON.stringify(window.sessionStorage));
    expect(stored).not.toContain('Harbour');
    expect(stored).not.toContain(new URLSearchParams(links[0]!.split('#')[1]).get('invite'));

    const waiting = organiser.getByLabel('Waiting');
    await waiting.getByRole('button', { name: 'Refresh' }).click();
    await expect(waiting).toContainText('1 person is waiting', slow);
    await expect(organiser.locator('tr[data-state="waiting"]').getByLabel('Name')).toHaveValue('Grace from the harbour');
    await waiting.getByRole('button', { name: 'Publish' }).click();
    await expect(waiting).toContainText('Published.', slow);
    // Nobody touches the member's page.
    await expect(row).toContainText('You’re in', { timeout: 90_000 });
    await expect(row).toContainText('You are the only member so far');
    await grace.screenshot({ path: join(SHOTS, 'join-in.png'), fullPage: true });
  });

  await check('the backup opens the same membership in another browser', async () => {
    const other = await (await web.open(browser)).newPage();
    await other.goto(`${APP}/credentials`);
    await other.getByLabel('Backup file').setInputFiles(asFile(card));
    await other.getByLabel('Its passphrase').fill('not the passphrase');
    await other.getByRole('button', { name: 'Restore' }).click();
    await expect(other.getByText('That did not open')).toBeVisible(slow);
    await other.getByLabel('Its passphrase').fill(PASS);
    await other.getByRole('button', { name: 'Restore' }).click();
    await expect(other.getByText('Card unlocked')).toBeVisible(slow);
    await expect(other.getByText('You have downloaded this card, or restored it')).toBeVisible();
    await nav(other, 'Show I’m a member');
    await other.getByRole('main').getByRole('button', { name: 'Connect to Nym' }).click();
    await other.getByLabel('Group link or address').fill(links[0]!.replace(/&invite.*/, ''));
    await other.getByRole('button', { name: 'Open group' }).click();
    await other.getByRole('button', { name: 'Prove membership' }).click(slow);
    await expect(other.getByText('Access granted')).toBeVisible(slow);
    await other.getByRole('link', { name: 'Open members’ content' }).click();
    await other.getByRole('button', { name: 'Open through Nym' }).click();
    await expect(other.getByText('We meet on the first Tuesday.')).toBeVisible(slow);
    await other.context().close();
  });

  await check('names move to another browser as an encrypted file', async () => {
    names = await save(organiser, 'Download encrypted names');
    expect(names).not.toMatch(/Grace|Henry/);
    const other = await (await web.open(browser)).newPage();
    await other.goto(`${APP}/issuer/members`);
    await connect(other);
    await signIn(other, keys.ada);
    await expect(other.locator('tr[data-state="member"]')).toHaveCount(1, slow);
    await other.getByText('Add names from a file').click();
    await other.getByLabel('File of names').setInputFiles(asFile(names));
    await other.getByLabel('Passphrase of the file').fill('not the passphrase');
    await other.getByRole('button', { name: 'Add names' }).click();
    await expect(other.getByText('Those names did not open')).toBeVisible(slow);
    await other.getByLabel('Passphrase of the file').fill(PASS);
    await other.getByRole('button', { name: 'Add names' }).click();
    await expect(other.locator('tr[data-state="member"]').getByLabel('Name')).toHaveValue('Grace from the harbour', slow);
    await expect(other.getByText('Henry')).toBeVisible();
    await other.context().close();
  });

  await check('a helper invites and sees who waits, and stops at once when suspended', async () => {
    await nav(organiser, 'Helpers');
    await organiser.getByLabel('Name', { exact: true }).fill('Front desk');
    await organiser.getByRole('checkbox', { name: 'Harbour reading group' }).check(slow);
    await organiser.getByRole('button', { name: 'Add and show the key' }).click();
    keys.desk = await organiser.getByLabel('Access key for Front desk').inputValue(slow);
    const desk = await (await web.open(browser)).newPage();
    await desk.goto(`${APP}/issuer`);
    await connect(desk);
    await signIn(desk, keys.desk);
    await expect(desk.getByText('Nobody is waiting to be let in.')).toBeVisible(slow);
    await expect(desk.locator('nav[aria-label="Console"]')).not.toContainText('Activity');
    await nav(desk, 'Invite people');
    await expect(desk.getByRole('heading', { name: 'Nobody is waiting' })).toBeVisible(slow);
    await expect(desk.getByRole('button', { name: 'Publish' })).toHaveCount(0);
    await expect(desk.getByRole('heading', { name: 'Members', exact: true })).toHaveCount(0);
    await desk.getByRole('button', { name: 'Create the link' }).click();
    const link = await desk.getByLabel('Link 1').inputValue(slow);

    // The second member takes the risk instead of the backup.
    const ivy = await (await web.open(browser)).newPage();
    await ivy.goto(link);
    await connect(ivy);
    await ivy.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await ivy.getByLabel('Repeat passphrase').fill(PASS);
    await ivy.getByRole('button', { name: 'Make my card' }).click();
    await ivy.getByLabel('I accept I may lose access').check(slow);
    await ivy.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(ivy.locator('[data-group]')).toContainText('Waiting for the organiser', slow);
    await ivy.context().close();
    await desk.getByRole('button', { name: 'Refresh' }).click();
    await expect(desk.getByRole('heading', { name: '1 person is waiting' })).toBeVisible(slow);

    const row = organiser.locator('[data-helper]');
    await row.getByRole('button', { name: 'Suspend' }).click();
    await row.getByRole('button', { name: 'Confirm' }).click();
    await expect(row).toContainText('Suspended', slow);
    await desk.getByRole('button', { name: 'Create the link' }).click();
    await expect(desk.getByText('This access key is suspended')).toBeVisible(slow);
    await desk.context().close();
  });

  await check('an organiser asks for a web site and can use it once the owner allowed it', async () => {
    const SITE = 'https://members.harbour.example';
    await nav(organiser, 'Web sites');
    // The address of a page is enough.
    await organiser.getByLabel('Address').fill('members.harbour.example/welcome?x=1');
    await organiser.getByRole('button', { name: 'Ask', exact: true }).click();
    const mine = organiser.locator(`[data-website="${SITE}"]`);
    await expect(mine).toContainText('Waiting for an answer', slow);
    await expect(mine.getByRole('button')).toHaveCount(0);
    await nav(owner, 'Web sites');
    const asked = owner.locator(`[data-website="${SITE}"]`);
    await expect(asked).toContainText('For the groups of', slow);
    await asked.getByRole('button', { name: 'Allow' }).click();
    await asked.getByRole('button', { name: 'Confirm' }).click();
    await expect(asked).toContainText('Allowed', slow);
    await nav(organiser, 'Groups');
    await organiser.getByRole('link', { name: 'New group' }).click();
    await organiser.getByRole('checkbox', { name: SITE }).check(slow);
  });

  await check('an organiser connects a Telegram group and a member gets a pass for it', async () => {
    const CHAT = -1005;
    await nav(owner, 'Overview');
    const bot = owner.locator('.panel', { has: owner.getByRole('heading', { name: 'Telegram' }) });
    await expect(bot).toContainText('Not listening yet', slow);
    await bot.getByRole('button', { name: 'Start listening' }).click();
    await expect(bot).toContainText('Telegram sends its messages to this service', slow);

    telegram.chat(CHAT, { 41: 'creator' }, { title: 'Harbour readers' }).members.set(BOT.id, { status: 'administrator', can_invite_users: true, can_restrict_members: true });
    await nav(organiser, 'Groups');
    await organiser.getByRole('link', { name: 'Manage', exact: true }).first().click(slow);
    const panel = organiser.locator('[data-telegram]');
    await panel.getByRole('button', { name: 'Connect a Telegram group' }).click(slow);
    const line = await panel.getByLabel('Line to post').inputValue(slow);
    expect(await panel.getByRole('link', { name: /^Add @/ }).getAttribute('href')).toContain(`https://t.me/${BOT.username}?startgroup=`);
    await telegram.deliver(web.stack, { message: { chat: { id: CHAT, type: 'supergroup' }, from: { id: 41 }, text: line } });
    await panel.getByRole('button', { name: 'See whether it is connected' }).click();
    await expect(panel).toContainText('Harbour readers', slow);
    await expect(panel).toContainText('Working');
    await organiser.screenshot({ path: join(SHOTS, 'console-telegram.png'), fullPage: true });

    await nav(grace, 'My card');
    await grace.getByRole('button', { name: 'Check now' }).click({ timeout: 3_000 }).catch(() => undefined);
    await grace.locator('[data-group]').getByRole('link', { name: 'Join the Telegram group' }).click(slow);
    await expect(grace.getByRole('heading', { name: /Harbour reading group on Telegram/ })).toBeVisible(slow);
    await expect(grace.getByText('People in that group see your Telegram account')).toBeVisible();
    await expect(grace.getByText('Telegram does not go through Nym')).toBeVisible();
    await expect(grace.getByText('In a small group people can still guess it')).toBeVisible();
    await expect(grace.getByText('until the next monthly check')).toBeVisible();
    await grace.getByRole('button', { name: 'Get my pass' }).click();
    const open = grace.getByRole('link', { name: 'Open Telegram' });
    await expect(open).toBeVisible(slow);
    await grace.screenshot({ path: join(SHOTS, 'telegram-pass.png'), fullPage: true });
    const pass = new URL((await open.getAttribute('href'))!).searchParams.get('start')!;
    expect(pass).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await everythingStored()).not.toContain(pass);
    expect(await grace.evaluate(() => JSON.stringify([window.localStorage, window.sessionStorage]))).not.toContain(pass);

    await telegram.deliver(web.stack, { message: { chat: { id: 77, type: 'private' }, from: { id: 77 }, text: `/start ${pass}` } });
    expect(telegram.said(77).at(-1)).toContain('can join the Telegram group of Harbour reading group');
    await grace.getByRole('button', { name: 'Make a new pass' }).click();
    await expect(grace.getByText('This card already let somebody in this month')).toBeVisible(slow);
    await expect(grace.getByRole('link', { name: 'Open the bot' })).toHaveAttribute('href', `https://t.me/${BOT.username}`);
  });

  await check('a removed member is told so, and a renewal is for later', async () => {
    await nav(organiser, 'Members');
    const row = organiser.locator('tr[data-state="member"]');
    await expect(row).toHaveCount(1, slow);
    await row.getByRole('checkbox').check();
    await organiser.getByLabel('New length, from today').selectOption('0');
    await organiser.getByRole('button', { name: 'Renew 1 selected' }).click();
    await organiser.getByRole('button', { name: 'Confirm' }).click();
    await expect(row).toContainText('No end', slow);
    await row.getByRole('checkbox').check();
    await organiser.getByRole('button', { name: 'Remove 1 selected' }).click();
    await organiser.getByRole('button', { name: 'Confirm' }).click();
    await expect(organiser.locator('tr[data-state="removed"]')).toHaveCount(1, slow);
    // Whoever waits stays outside when somebody else is removed.
    await expect(organiser.getByRole('heading', { name: '1 person is waiting' })).toBeVisible(slow);
    // The member comes back later, once the chain has the new list.
    await web.stack.drain();
    await grace.goto(`${APP}/credentials`);
    await grace.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await grace.getByRole('button', { name: 'Unlock' }).click();
    await connect(grace);
    await expect(grace.locator('[data-group]')).toContainText('No longer in this group', slow);
    await nav(organiser, 'Activity');
    await expect(organiser.getByRole('row', { name: /Front desk.*Created invitations.*Harbour/ })).toBeVisible(slow);
    await organiser.screenshot({ path: join(SHOTS, 'console-activity.png'), fullPage: true });
  });

  await check('an organiser asks a question when making a group', async () => {
    await nav(owner, 'Groups');
    await owner.getByRole('link', { name: 'New group' }).click();
    await owner.getByLabel('Name', { exact: true }).fill('Harbour builders');
    await owner.getByLabel('Who it is for').fill('People who built something at the harbour.');
    await owner.getByLabel('Question').fill('Shall we meet again?');
    await owner.getByLabel('Answers to choose from').fill('Yes\nNo');
    await owner.screenshot({ path: join(SHOTS, 'console-question.png'), fullPage: true });
    await owner.getByRole('button', { name: 'Create the group' }).click();
    await expect(owner.getByText('Your group is on its way')).toBeVisible(slow);
    await web.stack.drain();
    await owner.getByRole('link', { name: 'Manage the group' }).click();
    await owner.getByRole('link', { name: 'See the answers' }).click(slow);
    await expect(owner).toHaveURL(/\/redeem#gate=0x/);
    await owner.goto(`${APP}/issuer`);
    await connect(owner);
    await signIn(owner, web.stack.adminToken);
  });

  await check('members answer once without a name, and anyone can count again after closing', async () => {
    const { commitmentOf } = await import('../../packages/sdk/src/index.ts');
    const closes = Math.floor(Date.now() / 1000) + 40;
    const made = await web.stack.call<{ gateId: string }>('POST', '/v1/issuer/gates', {
      token: web.stack.adminToken,
      body: {
        name: 'fair', title: 'Fair', audiences: [APP], issuerStatement: 'Fictional members.', resources: [],
        actions: [{ name: 'question', title: 'Was the review fair?', deadline: closes, capacity: 4, choices: ['Yes', 'No'] }],
        members: web.demo.credentials.map((c) => commitmentOf(Uint8Array.from(Buffer.from(c.secret, 'hex'))).toString())
      }
    });
    await web.stack.drain();
    const voter = await (await web.open(browser, PHONE)).newPage();
    await voter.goto(`${APP}/redeem#gate=${made.data.gateId}`);
    await connect(voter);
    const question = voter.getByRole('region', { name: 'Was the review fair?' });
    await voter.getByRole('button', { name: 'Demo member A' }).click(slow);
    await question.getByLabel('No', { exact: true }).check(slow);
    await question.getByRole('button', { name: 'Vote', exact: true }).click();
    await expect(question).toContainText('1 vote on BNB testnet so far. The answers stay sealed', slow);
    await expect(voter.locator('.kv', { hasText: 'Your vote' })).toBeVisible();
    await voter.screenshot({ path: join(SHOTS, 'vote-open.png'), fullPage: true });
    // The same card again, with the other answer.
    await question.getByLabel('Yes', { exact: true }).check();
    await question.getByRole('button', { name: 'Vote', exact: true }).click();
    await expect(voter.getByText('Already claimed')).toBeVisible(slow);
    // The page notices by itself that the question has closed.
    await expect(question).toContainText('1 vote on BNB testnet, 1 published here.', { timeout: 90_000 });
    await question.getByRole('button', { name: 'Count again from the chain' }).click();
    await expect(question).toContainText('It is right: 1 vote, each found once on BNB testnet, and none missing.', slow);
    expect(await voter.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    expect((await read(voter)).match(JARGON)).toBeNull();
    await voter.screenshot({ path: join(SHOTS, 'vote-closed.png'), fullPage: true });
    expect(await voter.evaluate(() => JSON.stringify(window.localStorage))).not.toContain('Was the review fair');
    await voter.context().close();
  });

  await check('no page for members or organisers uses protocol terms', async () => {
    const gate = links[0]!.match(/gate=0x[0-9a-f]{64}/)![0];
    const found: string[] = [];
    const look = async (page: Page, path: string) => {
      const word = (await read(page)).match(JARGON);
      if (word) found.push(`${path}: ${word[0]}`);
    };
    const visitor = await context.newPage();
    for (const path of ['/join', '/credentials', '/verify', '/access', '/redeem', '/routing', '/settings', '/issuer', '/demo']) {
      await visitor.goto(`${APP}${path}`);
      await look(visitor, `${path}, before connecting`);
    }
    await visitor.goto(`${APP}/verify#gate=${web.demo.gateId}`);
    await connect(visitor);
    await expect(visitor.getByText('Group address')).toBeVisible(slow);
    for (const [label, path] of [['Show I’m a member', '/verify'], ['Members’ content', '/access'], ['Claim a benefit', '/redeem'], ['Check the connection', '/routing'], ['Join a group', '/join']] as const) {
      await nav(visitor, label);
      await look(visitor, path);
    }
    await visitor.goto(`${APP}/telegram#${gate}`);
    await connect(visitor);
    await expect(visitor.getByText('Before you go on')).toBeVisible(slow);
    await look(visitor, '/telegram');
    await visitor.getByRole('button', { name: /^Requests/ }).click();
    await look(visitor, 'the list of requests');
    await visitor.close();
    for (const label of ['Overview', 'Groups', 'Members', 'Helpers', 'Web sites', 'Activity', 'Organisers']) {
      await nav(owner, label);
      await expect(owner.getByRole('button', { name: 'Sign out' })).toBeVisible(slow);
      await owner.waitForTimeout(1200);
      await look(owner, label);
    }
    await nav(owner, 'Groups');
    await owner.getByRole('link', { name: 'New group' }).click();
    await look(owner, 'New group');
    await nav(owner, 'Groups');
    await owner.getByRole('link', { name: 'Manage', exact: true }).first().click(slow);
    await expect(owner.getByRole('heading', { name: 'Who runs it' })).toBeVisible(slow);
    await look(owner, 'Manage a group');
    await owner.screenshot({ path: join(SHOTS, 'console-group.png'), fullPage: true });
    expect(gate).toBeTruthy();
    expect(found).toEqual([]);
  });

  await check('the new pages fit a phone', async () => {
    const phone = await (await web.open(browser, PHONE)).newPage();
    const group = links[1]!.match(/gate=0x[0-9a-f]{64}/)![0];
    const wide: string[] = [];
    const measure = async (what: string) => {
      const size = phone.viewportSize()!;
      for (const width of PHONE_WIDTHS) {
        await phone.setViewportSize({ width, height: size.height });
        const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (over > 0) wide.push(`${what} at ${width}: ${over}px`);
      }
      await phone.setViewportSize(size);
    };
    await phone.goto(links[1]!);
    await connect(phone);
    await expect(phone.getByLabel('The group')).toContainText('Members of the Harbour', slow);
    await measure('/join');
    await phone.screenshot({ path: join(SHOTS, 'join-phone.png'), fullPage: true });
    await phone.goto(`${APP}/telegram#${group}`);
    await connect(phone);
    await expect(phone.getByRole('heading', { name: 'Before you go on' }).or(phone.getByText('Before you go on'))).toBeVisible(slow);
    await measure('/telegram');
    await phone.screenshot({ path: join(SHOTS, 'telegram-phone.png'), fullPage: true });
    await phone.goto(`${APP}/issuer/members`);
    await connect(phone);
    await signIn(phone, keys.ada);
    await expect(phone.getByRole('heading', { name: '1 person is waiting' })).toBeVisible(slow);
    await phone.waitForTimeout(800);
    await measure('/issuer/members');
    await phone.screenshot({ path: join(SHOTS, 'members-phone.png'), fullPage: true });
    await phone.goto(`${APP}/issuer/websites`);
    await connect(phone);
    await signIn(phone, keys.ada);
    await expect(phone.getByText('https://members.harbour.example').first()).toBeVisible(slow);
    await measure('/issuer/websites');
    expect(wide).toEqual([]);
    await phone.context().close();
  });

  await check('an organiser asks for tBNB and somebody joins with a wallet from the browser', async () => {
    await nav(organiser, 'Groups');
    await organiser.getByRole('link', { name: 'Manage', exact: true }).first().click(slow);
    const rule = organiser.locator('[data-wallet-rule]');
    await rule.getByLabel('At least').fill('0.5');
    await rule.getByRole('button', { name: 'Allow joining with a wallet' }).click();
    await expect(rule).toContainText('at least 0.5 tBNB', slow);
    const link = await rule.getByLabel('Link to share').inputValue();
    expect(link).not.toContain('invite');

    const account = privateKeyToAccount(generatePrivateKey());
    const node = (method: string, params: unknown[]) => web.stack.chain.publicClient.request({ method, params } as never);
    const ida = await (await web.open(browser, PHONE)).newPage();
    const asked: string[] = [];
    let declined = true;
    await ida.exposeFunction('__wallet', async (method: string, params: [string, string]) => {
      asked.push(method);
      if (method === 'eth_requestAccounts') return [account.address];
      if (method !== 'personal_sign' || declined) return null;
      return account.signMessage({ message: { raw: params[0] as `0x${string}` } });
    });
    // What a wallet extension puts into a page (EIP-6963).
    await ida.addInitScript({
      content: `
        const request = async ({ method, params }) => {
          const answer = await window.__wallet(method, params);
          if (answer === null) throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
          return answer;
        };
        window.addEventListener('eip6963:requestProvider', () =>
          window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { uuid: 'test-wallet', name: 'Test Wallet' }, provider: { request } } })));`
    });
    await ida.goto(link);
    await connect(ida);
    await expect(ida.getByText('Your wallet is visible now')).toBeVisible(slow);
    await expect(ida.getByText('Later visits and claims use only your card')).toBeVisible();
    const sign = ida.getByRole('button', { name: 'Sign with Test Wallet' });
    await expect(sign).toBeDisabled();
    await ida.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await ida.getByLabel('Repeat passphrase').fill(PASS);
    await ida.getByRole('button', { name: 'Make my card' }).click();
    await ida.getByLabel('I accept I may lose access').check(slow);
    // The page has not spoken to the wallet before the button is pressed.
    expect(asked).toEqual([]);
    await sign.click();
    await expect(ida.getByText('You declined in your wallet')).toBeVisible(slow);
    declined = false;
    await sign.click();
    await expect(ida.getByText('This wallet does not hold enough')).toBeVisible(slow);
    await ida.screenshot({ path: join(SHOTS, 'join-wallet.png'), fullPage: true });
    expect((await read(ida)).match(JARGON)).toBeNull();
    expect(await ida.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await node('anvil_setBalance', [account.address, `0x${parseEther('0.5').toString(16)}`]);
    await node('anvil_mine', ['0x4']);
    await sign.click();
    const row = ida.locator('[data-group]');
    await expect(row).toContainText('Waiting for the organiser', slow);
    expect(new Set(asked)).toEqual(new Set(['eth_requestAccounts', 'personal_sign']));
    const mine = await ida.evaluate(() => JSON.stringify([window.localStorage, window.sessionStorage]));
    for (const place of [mine, await everythingStored()]) expect(place.toLowerCase()).not.toContain(account.address.slice(2).toLowerCase());

    await nav(organiser, 'Members');
    await expect(organiser.locator('tr[data-state="waiting"]').filter({ hasText: 'joined with a wallet' })).toHaveCount(1, slow);
    const waiting = organiser.getByLabel('Waiting');
    await waiting.getByRole('button', { name: 'Publish' }).click();
    await expect(waiting).toContainText('Published.', slow);
    await expect(row).toContainText('You’re in', { timeout: 90_000 });
    await ida.context().close();
  });

  await check('nothing left without the mixnet and the console is clean', async () => {
    expect(seen.escaped).toEqual([]);
    expect(seen.pageErrors).toEqual([]);
    expect(seen.consoleErrors).toEqual([]);
  });
} finally {
  await browser.close();
  await web.stop();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
