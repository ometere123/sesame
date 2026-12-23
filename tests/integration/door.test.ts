// The Telegram door on the real Worker, a local chain and a stand-in for Telegram. See
// support/telegram.ts for what that stand-in does and does not show.
import type { Hex } from 'viem';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { monthOf } from '../../packages/types/src/index.ts';
import { card, code, group, people } from './support/people.ts';
import { convertV4MiniflareOptions } from 'miniflare';
import { sha256, startStack, type Stack } from './support/stack.ts';
import { BOT, fakeTelegram, TOKEN } from './support/telegram.ts';

const tg = fakeTelegram();
const CHAT = -1001000000001;
const ADMIN = 501;
const month = monthOf(Date.now() / 1000);
const before = (m: number): number => (m % 100 === 1 ? m - 89 : m - 1);
const DAY = 86_400;

let stack: Stack;
let who: ReturnType<typeof people>;
let organiser: Awaited<ReturnType<ReturnType<typeof people>['organiser']>>;
let member: Awaited<ReturnType<ReturnType<typeof people>['member']>>;
let gateId: Hex;
const cards = Array.from({ length: 8 }, card);

const db = async () => stack.db();
const run = async (sql: string, ...params: unknown[]) => (await db()).prepare(sql).bind(...params).run();
const all = async <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => (await (await db()).prepare(sql).bind(...params).all<T>()).results;
const passOf = (url: string): string => new URL(url).searchParams.get('start')!;
const start = (account: number, pass?: string, updateId?: number) =>
  tg.deliver(stack, { ...(updateId ? { update_id: updateId } : {}), message: { message_id: 1, date: 0, chat: { id: account, type: 'private' }, from: { id: account, is_bot: false, first_name: 'x' }, text: pass ? `/start ${pass}` : '/start' } });
const post = (from: number, text: string, more: Record<string, unknown> = {}, chatId = CHAT) =>
  tg.deliver(stack, { message: { message_id: 1, date: 0, chat: { id: chatId, type: tg.chats.get(chatId)!.type, title: 'x' }, from: { id: from, is_bot: false, first_name: 'x' }, text, ...more } });
const doorRow = async () => (await all<{ door_id: Hex; chat_id: number; invite_link: string; reminded_month: number | null; reminded_at: number | null }>('SELECT * FROM doors WHERE gate_id = ?1', gateId))[0]!;
const askToJoin = async (account: number, link?: string, more: Record<string, unknown> = {}) => {
  tg.chats.get(CHAT)!.requests.add(account);
  return tg.deliver(stack, { chat_join_request: { chat: { id: CHAT, type: 'supergroup' }, from: { id: account, is_bot: false, first_name: 'x' }, user_chat_id: account, date: 0, invite_link: { invite_link: link ?? (await doorRow()).invite_link }, ...more } });
};
const inChat = (account: number) => tg.chats.get(CHAT)!.members.has(account);
const lastSaid = (account: number) => tg.said(account).at(-1) ?? '';
const letIn = async (index: number, account: number) => {
  await start(account, passOf((await member.openDoor({ gateId, secret: cards[index]!.secret })).url));
  await askToJoin(account);
  expect(inChat(account)).toBe(true);
};

beforeAll(async () => {
  stack = await startStack(8963, { bindings: { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_DOOR: 'on' }, outbound: tg.outbound });
  who = people(stack);
  organiser = await who.organiser();
  member = await who.member();
  gateId = (await organiser.createGate(group('harbour', { members: cards.map((c) => c.commitment) }))).gateId;
  await stack.drain();
});
afterAll(async () => {
  await stack?.stop();
});
beforeEach(() => {
  tg.state.down = tg.state.busy = false;
  tg.state.failing = '';
});

describe('the webhook', () => {
  it('is registered by the owner with a secret that follows from the token', async () => {
    expect(await organiser.getTelegram()).toMatchObject({ configured: true, bot: BOT.username, listening: false });
    expect(await organiser.registerTelegram()).toEqual({ bot: BOT.username });
    expect(tg.state.webhook).toMatchObject({ url: tg.expectedUrl, allowed_updates: ['message', 'chat_join_request'] });
    expect(tg.state.webhook!.secret_token).toMatch(/^[0-9a-f]{64}$/);
    expect(tg.state.webhook!.secret_token).not.toContain(TOKEN.slice(-20));
    expect(await organiser.getTelegram()).toMatchObject({ listening: true });
  });

  it('refuses updates without the secret or with a wrong one, and does nothing for them', async () => {
    const asked = tg.calls.length;
    const update = { message: { chat: { id: 1, type: 'private' }, from: { id: 1 }, text: '/start' } };
    for (const headers of [{} as Record<string, string>, { 'x-telegram-bot-api-secret-token': 'f'.repeat(64) }, { 'x-telegram-bot-api-secret-token': TOKEN }]) {
      expect((await tg.deliver(stack, update, headers)).code).toBe('UNAUTHORIZED');
    }
    expect(tg.calls.length).toBe(asked);
    expect(await all('SELECT * FROM telegram_updates')).toEqual([]);
  });

  it('ignores a repeated update', async () => {
    await start(601, undefined, 9001);
    await start(601, undefined, 9001);
    expect(tg.said(601)).toHaveLength(1);
  });

  it('handles an update again if Telegram failed the first time', async () => {
    tg.state.failing = 'sendMessage';
    expect((await start(602, undefined, 9002)).status).toBe(503);
    tg.state.failing = '';
    expect((await start(602, undefined, 9002)).status).toBe(200);
    expect(lastSaid(602)).toContain('members of a Saesame group');
  });

  it('stops answering an account that keeps writing, without storing anything about it', async () => {
    for (let i = 0; i < 14; i++) expect((await start(603)).status).toBe(200);
    expect(tg.said(603)).toHaveLength(10);
    expect((await start(604)).status).toBe(200);
    expect(tg.said(604)).toHaveLength(1);
  });

  it('neither stores nor answers what people write in a chat', async () => {
    tg.chat(CHAT, { [ADMIN]: 'creator', 502: 'member', [BOT.id]: 'member' });
    const rows = (await all('SELECT * FROM telegram_updates')).length;
    const asked = tg.calls.length;
    for (const text of ['hello', '/start', '/help me', 'see /connect abc', '/weather@other_bot paris']) expect((await post(502, text)).status).toBe(200);
    expect((await tg.deliver(stack, { something_new: {} })).status).toBe(200);
    expect(tg.calls.length).toBe(asked);
    expect((await all('SELECT * FROM telegram_updates')).length).toBe(rows);
  });
});

describe('connecting a chat', () => {
  const rights = (extra: object) => tg.chats.get(CHAT)!.members.set(BOT.id, { status: 'administrator', ...extra });

  it('shows no door before there is one', async () => {
    expect((await member.readGate(gateId)).door).toBeNull();
    expect(await code(member.openDoor({ gateId, secret: cards[0]!.secret }))).toBe('NOT_FOUND');
    expect(await organiser.getDoor(gateId)).toEqual({ available: true, connected: false });
  });

  it('needs the code, an administrator and the two rights, and keeps the code until then', async () => {
    const made = await organiser.connectDoor(gateId);
    const secret = made.command.split(' ')[1]!;
    expect(made.command).toBe(`/connect@${BOT.username} ${secret}`);
    expect(made.addUrl).toBe(`https://t.me/${BOT.username}?startgroup=${secret}&admin=invite_users+restrict_members`);
    expect(JSON.stringify(await all('SELECT * FROM door_codes'))).not.toContain(secret);

    const quiet = tg.said(CHAT).length;
    await post(ADMIN, `/connect ${'x'.repeat(43)}`);
    expect(tg.said(CHAT).length).toBe(quiet);
    await post(502, made.command);
    expect(lastSaid(CHAT)).toContain('Only an administrator');
    // Posting as a linked channel is not posting as an administrator.
    await post(136817688, made.command, { sender_chat: { id: -1009999 } });
    expect(lastSaid(CHAT)).toContain('Only an administrator');
    await post(ADMIN, made.command);
    expect(lastSaid(CHAT)).toContain('make the bot an administrator');
    rights({ can_invite_users: true });
    await post(ADMIN, made.command);
    expect(lastSaid(CHAT)).toContain('allow it to ban users');
    expect(await organiser.getDoor(gateId)).toMatchObject({ connected: false });

    rights({ can_invite_users: true, can_restrict_members: true });
    await post(ADMIN, `/start@${BOT.username} ${secret}`);
    expect(lastSaid(CHAT)).toContain('This chat now belongs to Group harbour');
    expect(await organiser.getDoor(gateId)).toEqual({ available: true, connected: true, joined: 0, title: 'Harbour chat', public: false, missing: [] });
    expect((await member.readGate(gateId)).door).toEqual({ id: (await doorRow()).door_id, bot: BOT.username, month });

    // The code worked once.
    tg.chat(-1002, { [ADMIN]: 'creator', [BOT.id]: 'administrator' }).members.set(BOT.id, { status: 'administrator', can_invite_users: true, can_restrict_members: true });
    const heard = tg.said(-1002).length;
    await post(ADMIN, made.command, {}, -1002);
    expect(tg.said(-1002).length).toBe(heard);
    expect(await code(organiser.connectDoor(gateId))).toBe('DOOR_CONNECTED');
  });

  it('accepts an administrator who posts anonymously, refuses an expired code and gives a chat to one group', async () => {
    const other = (await organiser.createGate(group('lighthouse'))).gateId;
    const made = await organiser.connectDoor(other);
    await post(ADMIN, made.command);
    expect(lastSaid(CHAT)).toContain('already connected');
    await post(1087968824, made.command, { sender_chat: { id: -1002 } }, -1002);
    expect(lastSaid(-1002)).toContain('This chat now belongs to Group lighthouse');
    await organiser.removeDoor(other);

    const late = await organiser.connectDoor(other);
    await run('UPDATE door_codes SET expires_at = ?1', Math.floor(Date.now() / 1000) - 1);
    await post(ADMIN, late.command, {}, -1002);
    expect(await organiser.getDoor(other)).toMatchObject({ connected: false });
  });

  it('does not connect with a code whose organiser was suspended since', async () => {
    const made = await organiser.createOrganiser('mara', { groups: 2, publicationsPerDay: 5, claims: 10 });
    const mara = await who.organiser(made.key);
    const hers = (await mara.createGate(group('boathouse'))).gateId;
    const command = (await mara.connectDoor(hers)).command;
    await organiser.changeOrganiser(made.id, { suspended: true });
    await post(ADMIN, command, {}, -1002);
    expect(await organiser.getDoor(hers)).toMatchObject({ connected: false });
  });
});

describe('getting in', () => {
  it('lets one account in with a pass the service has only the hash of', async () => {
    const pass = await member.openDoor({ gateId, secret: cards[0]!.secret });
    expect(pass.url).toMatch(new RegExp(`^https://t\\.me/${BOT.username}\\?start=[A-Za-z0-9_-]{43}$`));
    const [row] = await all<{ pass_hash: string }>('SELECT pass_hash FROM door_passes');
    expect(row!.pass_hash).toBe(sha256(passOf(pass.url)));

    await start(701, passOf(pass.url));
    expect(lastSaid(701)).toContain((await doorRow()).invite_link);
    expect(lastSaid(701)).toContain('People in that group see your Telegram account');
    await askToJoin(701);
    expect(inChat(701)).toBe(true);
    expect(await organiser.getDoor(gateId)).toMatchObject({ joined: 1 });
  });

  it('keeps nothing that ties the card to the account', async () => {
    const passes = await all('SELECT * FROM door_passes');
    expect(passes).toEqual([{ door_id: (await doorRow()).door_id, month, nullifier: expect.any(String), pass_hash: null, expires_at: null }]);
    const accounts = await all('SELECT * FROM door_accounts');
    expect(accounts).toEqual([{ door_id: (await doorRow()).door_id, telegram_id: 701, valid_month: month }]);
    const everything: string[] = [];
    for (const { name } of await all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%' AND name NOT IN ('door_accounts', 'door_joined')")) everything.push(JSON.stringify(await all(`SELECT * FROM ${name}`)));
    expect(everything.join('')).not.toMatch(/\b701\b/);
    // Without a row number there is no order of arrival to compare.
    for (const table of ['door_passes', 'door_accounts', 'door_joined', 'telegram_updates']) await expect(all(`SELECT rowid FROM ${table}`)).rejects.toThrow(/rowid/);
    const log = await all<{ action: string; detail: string }>("SELECT action, detail FROM audit_log WHERE action LIKE 'door.%'");
    expect(new Set(log.map((l) => l.action))).toEqual(new Set(['door.webhook', 'door.connect', 'door.remove']));
    expect(log.every((l) => l.detail === '')).toBe(true);
  });

  it('gives one card one account a month, and a used pass to nobody else', async () => {
    expect(await code(member.openDoor({ gateId, secret: cards[0]!.secret }))).toBe('DOOR_USED');
    const pass = passOf((await member.openDoor({ gateId, secret: cards[1]!.secret })).url);
    await start(702, pass);
    await start(703, pass);
    expect(lastSaid(702)).toContain('can join');
    expect(lastSaid(703)).toContain('That pass does not work');
    // Two at once: one of them.
    const contested = passOf((await member.openDoor({ gateId, secret: cards[2]!.secret })).url);
    await Promise.all([start(704, contested), start(705, contested)]);
    expect([lastSaid(704), lastSaid(705)].filter((t) => t.includes('can join'))).toHaveLength(1);
    expect(await all('SELECT * FROM door_accounts WHERE telegram_id IN (704, 705)')).toHaveLength(1);
  });

  it('lets the same card replace a pass that was not used', async () => {
    const lost = passOf((await member.openDoor({ gateId, secret: cards[3]!.secret })).url);
    const kept = passOf((await member.openDoor({ gateId, secret: cards[3]!.secret })).url);
    await start(706, lost);
    expect(lastSaid(706)).toContain('That pass does not work');
    await start(706, kept);
    expect(lastSaid(706)).toContain('can join');
    expect(await code(member.openDoor({ gateId, secret: cards[3]!.secret }))).toBe('DOOR_USED');
  });

  it('refuses expired, invented and last month’s passes', async () => {
    const pass = passOf((await member.openDoor({ gateId, secret: cards[4]!.secret })).url);
    await run('UPDATE door_passes SET expires_at = ?2 WHERE pass_hash = ?1', sha256(pass), Math.floor(Date.now() / 1000) - 1);
    await start(707, pass);
    await start(707, 'A'.repeat(43));
    await run('UPDATE door_passes SET expires_at = ?2, month = ?3 WHERE pass_hash = ?1', sha256(pass), Math.floor(Date.now() / 1000) + 600, before(month));
    await start(707, pass);
    expect(tg.said(707)).toHaveLength(3);
    expect(tg.said(707).every((t) => t.includes('That pass does not work'))).toBe(true);
    await run('DELETE FROM door_passes WHERE month < ?1', month);
  });

  it('leaves the pass unused for accounts that need none', async () => {
    const pass = passOf((await member.openDoor({ gateId, secret: cards[4]!.secret })).url);
    await start(502, pass);
    expect(lastSaid(502)).toContain('already in the Telegram group');
    await start(701, pass);
    expect(lastSaid(701)).toContain('Your pass was not used');
    tg.chats.get(CHAT)!.banned.add(708);
    await start(708, pass);
    expect(lastSaid(708)).toContain('banned');
    await start(709, pass);
    expect(lastSaid(709)).toContain('can join');
  });

  it('keeps the pass when the bot has lost the chat', async () => {
    const pass = passOf((await member.openDoor({ gateId, secret: cards[5]!.secret })).url);
    const chat = tg.chats.get(CHAT)!;
    const bot = chat.members.get(BOT.id)!;
    chat.members.delete(BOT.id);
    await start(710, pass);
    expect(lastSaid(710)).toContain('Your pass was not used');
    chat.members.set(BOT.id, bot);
    await start(710, pass);
    expect(lastSaid(710)).toContain('can join');
  });

  it('answers only requests that came through its own link, and only for valid accounts', async () => {
    await askToJoin(720);
    expect(inChat(720)).toBe(false);
    expect(lastSaid(720)).toContain('Only members can join');
    // Another link is the administrators' business.
    const asked = tg.calls.length;
    await askToJoin(721, 'https://t.me/+theirs');
    expect(tg.calls.length).toBe(asked);
    // A request that comes with a question to answer in time.
    await askToJoin(722, undefined, { query_id: 'q1' });
    expect(tg.calls.some((c) => c.method === 'answerChatJoinRequestQuery' && c.params.chat_join_request_query_id === 'q1' && c.params.result === 'decline')).toBe(true);
  });

  it('refuses proofs for another pass, month, door, group version or person', async () => {
    const outsider = card();
    expect(await code(member.openDoor({ gateId, secret: outsider.secret }))).toBe('REVOKED');
    // Taken from a real request on its way to the service, then changed.
    const door = (await doorRow()).door_id;
    const spied = await who.member();
    let sent: Record<string, unknown> = {};
    const dispatch = stack.mf.dispatchFetch.bind(stack.mf);
    stack.mf.dispatchFetch = (async (url: string, init: { body?: string }) => {
      if (String(url).endsWith('/passes')) {
        sent = JSON.parse(init.body!) as Record<string, unknown>;
        return Response.json({ ok: true, data: { expiresAt: 0 }, requestId: 'x' });
      }
      return dispatch(url, init as never);
    }) as never;
    try {
      await spied.openDoor({ gateId, secret: cards[6]!.secret });
    } finally {
      stack.mf.dispatchFetch = dispatch as never;
    }
    const send = async (change: Record<string, unknown>, at = door) => (await stack.call('POST', `/v1/doors/${at}/passes`, { body: { ...sent, ...change } })).code;
    expect(await send({ passHash: 'ab'.repeat(32) })).toBe('BAD_PROOF');
    expect(await send({ month: before(month) })).toBe('INVALID_CHALLENGE');
    expect(await send({ epoch: 99 })).toBe('STALE_ROOT');
    expect(await send({ gateId: `0x${'11'.repeat(32)}` })).toBe('NOT_FOUND');
    expect(await send({}, `0x${'22'.repeat(32)}`)).toBe('NOT_FOUND');
    const proof = sent.proof as { points: string[]; nullifier: string };
    expect(await send({ proof: { ...proof, nullifier: '12345' } })).toBe('BAD_PROOF');
    expect(await send({})).toBeUndefined();
  });

  it('gives a door proof no relation to a login or a claim', async () => {
    const spent = (await all<{ nullifier: string }>('SELECT nullifier FROM door_passes')).map((r) => r.nullifier);
    const access = await member.proveAccess({ gateId, secret: cards[0]!.secret });
    expect(access.capability).toBeTruthy();
    const claim = await member.prepareClaim({ gateId, actionId: (await member.readGate(gateId)).policy.actions[0]!.id, secret: cards[0]!.secret });
    expect(spent).not.toContain(claim.nullifier);
    // A login proof says something else, so it opens no door.
    const seen = JSON.stringify(await all('SELECT * FROM challenges'));
    expect(spent.some((n) => seen.includes(n))).toBe(false);
  });
});

describe('the month after', () => {
  const lapse = () => run('UPDATE door_accounts SET valid_month = ?1', before(month));
  const graceOver = () => run('UPDATE doors SET reminded_at = ?1', Math.floor(Date.now() / 1000) - 7 * DAY - 1);
  const reminders = () => tg.calls.filter((c) => c.method === 'sendMessage' && String(c.params.text).includes('is over')).map((c) => c.params.chat_id);
  const bans = () => tg.calls.filter((c) => c.method === 'banChatMember').map((c) => c.params.user_id);

  it('reminds everybody the bot let in, once, and removes nobody for seven days', async () => {
    for (const account of [702, 706, 709]) await askToJoin(account);
    // Somebody an administrator added, and a member who became one.
    tg.chats.get(CHAT)!.members.set(709, { status: 'administrator' });
    await lapse();
    tg.blocked.add(706);
    expect(await stack.runJob('sync')).toContain('doors=reminded=4 complete');
    expect(reminders().sort()).toEqual([701, 702, 706, 709]);
    expect(await stack.runJob('sync')).toContain('doors=idle');
    expect(reminders()).toHaveLength(4);
    expect(bans()).toEqual([]);
    expect(inChat(701)).toBe(true);
    // Accounts that never asked to join are forgotten at once.
    expect((await all<{ telegram_id: number }>('SELECT telegram_id FROM door_accounts')).map((r) => r.telegram_id).sort()).toEqual([701, 702, 706, 709]);
  });

  it('renews with the same steps and keeps the person in the chat', async () => {
    // A new month: the card's use in the old one does not count.
    await run('DELETE FROM door_passes');
    const pass = passOf((await member.openDoor({ gateId, secret: cards[0]!.secret })).url);
    await start(701, pass);
    expect(lastSaid(701)).toContain('Renewed');
    expect(await all('SELECT valid_month FROM door_accounts WHERE telegram_id = 701')).toEqual([{ valid_month: month }]);
  });

  it('removes nobody while Telegram, the chain or a right is missing, or the group is paused', async () => {
    await graceOver();
    tg.state.down = true;
    expect(await stack.runJob('sync')).toContain('doors=unreachable');
    tg.state.down = false;
    tg.state.busy = true;
    expect(await stack.runJob('sync')).toContain('doors=unreachable');
    tg.state.busy = false;
    const bot = tg.chats.get(CHAT)!.members.get(BOT.id)!;
    bot.can_restrict_members = false;
    expect(await stack.runJob('sync')).toContain('doors=no-rights');
    bot.can_restrict_members = true;
    stack.rpcProxy.swallowed.add('eth_call');
    expect(await stack.runJob('sync')).not.toContain('doors=removed');
    stack.rpcProxy.swallowed.clear();
    expect(bans()).toEqual([]);
    await organiser.setPaused(gateId, true);
    await stack.drain();
    expect(await stack.runJob('sync')).toContain('doors=paused');
    await organiser.setPaused(gateId, false);
    await stack.drain();
    // The pause cost people time to renew, so they are told again and get seven more days.
    expect(await stack.runJob('sync')).toContain('complete');
    expect(await stack.runJob('sync')).toContain('doors=idle');
    expect(bans()).toEqual([]);
  });

  it('then removes those who did not renew, never an administrator, and leaves nobody banned', async () => {
    await graceOver();
    expect(await stack.runJob('sync')).toContain('doors=removed=2');
    expect(bans().sort()).toEqual([702, 706]);
    expect(tg.chats.get(CHAT)!.banned.has(702)).toBe(false);
    expect([701, 702, 706, 709, 502, ADMIN].map(inChat)).toEqual([true, false, false, true, true, true]);
    // Nothing about them is left.
    expect((await all<{ telegram_id: number }>('SELECT telegram_id FROM door_accounts UNION SELECT telegram_id FROM door_joined')).map((r) => r.telegram_id)).toEqual([701]);
    // They can come back with a new pass.
    await letIn(1, 702);
  });

  it('drops old updates and passes', async () => {
    await run('UPDATE telegram_updates SET day = day - 3');
    await run('INSERT INTO door_passes (door_id, month, nullifier) VALUES (?1, ?2, ?3)', (await doorRow()).door_id, before(month), '9');
    await stack.runJob('sync');
    expect(await all('SELECT * FROM telegram_updates')).toEqual([]);
    expect(await all('SELECT * FROM door_passes WHERE month < ?1', month)).toEqual([]);
  });
});

describe('changes to the chat', () => {
  it('follows a chat that became a supergroup under a new number', async () => {
    const chat = tg.chats.get(CHAT)!;
    const moved = -1007;
    tg.chats.set(moved, chat);
    await tg.deliver(stack, { message: { message_id: 1, date: 0, chat: { id: CHAT, type: 'group' }, migrate_to_chat_id: moved } });
    expect(await doorRow()).toMatchObject({ chat_id: moved, invite_link: null });
    await start(702);
    expect((await doorRow()).invite_link).toMatch(/^https:\/\/t\.me\//);
    await run('UPDATE doors SET chat_id = ?1', CHAT);
  });

  it('forgets every account when the organiser disconnects, and removes nobody', async () => {
    const link = (await doorRow()).invite_link;
    await organiser.removeDoor(gateId);
    for (const table of ['doors', 'door_accounts', 'door_joined', 'door_passes']) expect(await all(`SELECT * FROM ${table}`)).toEqual([]);
    expect(inChat(701)).toBe(true);
    expect(tg.chats.get(CHAT)!.links.get(link)!.revoked).toBe(true);
    expect((await member.readGate(gateId)).door).toBeNull();
  });
});

describe('the switch', () => {
  it('keeps the door shut although the token is stored', async () => {
    const calls = tg.calls.length;
    await stack.mf.setOptions(convertV4MiniflareOptions({ ...stack.options, bindings: { ...stack.options.bindings, TELEGRAM_DOOR: 'off' } }));
    expect((await stack.call<{ configured: boolean }>('GET', '/v1/issuer/telegram', { token: stack.adminToken })).data).toEqual({ configured: false });
    expect(await organiser.getDoor(gateId)).toMatchObject({ available: false });
    expect(await stack.runJob('sync')).not.toContain('doors=');
    expect(tg.calls).toHaveLength(calls);
  });
});
