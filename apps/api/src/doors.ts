/**
 * The Telegram door: a member shows over Nym that they are in the group, and gets a pass that lets
 * one Telegram account into the group's chat for this UTC month.
 *
 * Invariants:
 * - One card lets in one account per door and month. The proof has a scope of its own, so it cannot
 *   be tied to a login, a claim or another month.
 * - The browser makes the pass and sends only its hash. While a pass is unused the same card can
 *   replace it; once used it cannot.
 * - No row, log line or time ties a card or a nullifier to an account. When a pass is used, its hash
 *   is wiped from the nullifier's row in the same transaction that lets the account in.
 * - Only accounts the bot itself let in are ever removed, never an administrator, and nobody while
 *   Telegram or the chain cannot be reached or the group is paused.
 *
 * What remains: the service sees the proof and, soon after, the account. It keeps no record, but in
 * a small group the time alone can give somebody away. The interface says so.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import type { Hex } from 'viem';
import { CHAIN_ID, doorMessage, doorPassRequest, doorScope, fieldHash, monthOf, type DoorPassView, type DoorView, type Policy } from '@saesame/types';
import { gateFor, only } from './access.ts';
import { admit, type Lanes } from './admission.ts';
import { contractsOf, finalizedGate, rpc, verifyProofOnChain } from './chain.ts';
import { ApiError, now, randomToken, sameDigest, sha256Hex, type Env } from './env.ts';
import { audit, auditEntry } from './gates.ts';
import { body, ok, type App } from './http.ts';
import { splitPoints } from './points.ts';
import { bot, isAdmin, isInChat, memberOf, readBot, say, telegram, TelegramDown, TelegramRefused, telegramConfigured, webhookSecret, type ChatMember } from './telegram.ts';

/** Per gate and minute. See admission.ts. */
export const DOOR_LANES: Lanes = { free: 30, paid: 120, bits: 17 };
const PASS_SECONDS = 30 * 60;
const CODE_SECONDS = 30 * 60;
const DAY = 86_400;
/** Between the reminder and the removal. */
const GRACE_SECONDS = 7 * DAY;
/** Accounts handled in one run. Each reminder is one call to Telegram, each removal up to four. */
const REMINDERS_PER_RUN = 25;
const REMOVALS_PER_RUN = 6;
/** Months after which an account is forgotten even if the bot never got to its chat. */
const FORGET_MONTHS = 3;

interface Door {
  door_id: Hex;
  gate_id: Hex;
  chat_id: number;
  invite_link: string | null;
  reminded_month: number | null;
  reminded_at: number | null;
  remind_cursor: number | null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthsBefore = (month: number, n: number): number => {
  const count = Math.floor(month / 100) * 12 + (month % 100) - 1 - n;
  return Math.floor(count / 12) * 100 + (count % 12) + 1;
};
const nameOf = (month: number): string => `${MONTHS[(month % 100) - 1]} ${Math.floor(month / 100)}`;

/** What members are told about the door, if the group has one that works. */
export async function doorOf(env: Env, gateId: string): Promise<DoorView | null> {
  if (!telegramConfigured(env)) return null;
  const row = await env.DB.prepare('SELECT d.door_id, b.username FROM doors d, telegram_bot b WHERE d.gate_id = ?1').bind(gateId).first<{ door_id: Hex; username: string }>();
  return row ? { id: row.door_id, bot: row.username, month: monthOf(now()) } : null;
}

/** For a write that may meet a value that has to be unique. Any other failure stays a failure. */
const taken = (error: unknown): null => {
  if (!/UNIQUE constraint/i.test(String(error))) throw error;
  return null;
};

export const doors = new Hono<App>();

/** Exchanges a proof for permission to use one pass. The answer says nothing about any account. */
doors.post('/doors/:doorId/passes', async (c) => {
  const input = await body(c, doorPassRequest);
  if (!telegramConfigured(c.env)) throw new ApiError('NOT_FOUND');
  const door = await c.env.DB.prepare('SELECT door_id FROM doors WHERE door_id = ?1 AND gate_id = ?2').bind(c.req.param('doorId'), input.gateId).first<{ door_id: Hex }>();
  if (!door) throw new ApiError('NOT_FOUND');
  // A proof made just before midnight on the last day belongs to a month that is over.
  if (input.month !== monthOf(now())) throw new ApiError('INVALID_CHALLENGE');
  await admit(c.env, `door:${input.gateId}`, DOOR_LANES, input.work);

  const client = rpc(c.env);
  const state = await finalizedGate(c.env, client, input.gateId as Hex);
  if (state.paused) throw new ApiError('GATE_PAUSED');
  if (state.epoch !== input.epoch || BigInt(input.proof.merkleTreeRoot) !== state.root) throw new ApiError('STALE_ROOT');
  const context = { chainId: CHAIN_ID, registry: contractsOf(c.env).registry, gateId: input.gateId as Hex, doorId: door.door_id, month: input.month };
  const scope = doorScope(context);
  const message = doorMessage({ ...context, epoch: state.epoch, root: state.root, passHash: `0x${input.passHash}` });
  if (BigInt(input.proof.scope) !== scope || BigInt(input.proof.message) !== message) throw new ApiError('BAD_PROOF');
  const valid = await verifyProofOnChain(c.env, client, state.blockNumber, splitPoints(input.proof.points), [state.root, BigInt(input.proof.nullifier), fieldHash(message), fieldHash(scope)]);
  if (!valid) throw new ApiError('BAD_PROOF');

  const expiresAt = now() + PASS_SECONDS;
  const stored = await c.env.DB.prepare(
    `INSERT INTO door_passes (door_id, month, nullifier, pass_hash, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (door_id, month, nullifier) DO UPDATE SET pass_hash = ?4, expires_at = ?5 WHERE door_passes.pass_hash IS NOT NULL`
  )
    .bind(door.door_id, input.month, input.proof.nullifier, input.passHash, expiresAt)
    .run()
    // Somebody else's pass hash, copied.
    .catch(taken);
  if (!stored) throw new ApiError('PASS_INVALID');
  if (stored.meta.changes !== 1) throw new ApiError('DOOR_USED');
  return ok(c, { expiresAt } satisfies DoorPassView, 201);
});

// ---- updates from Telegram ----

const id = z.number().int();
const person = z.object({ id, is_bot: z.boolean().optional() });
const message = z.object({
  chat: z.object({ id, type: z.string() }),
  from: person.optional(),
  sender_chat: z.object({ id }).optional(),
  text: z.string().optional(),
  migrate_to_chat_id: id.optional()
});
const joinRequest = z.object({ chat: z.object({ id }), from: person, user_chat_id: id, invite_link: z.object({ invite_link: z.string() }).optional(), query_id: z.string().optional() });
const updateSchema = z.object({ update_id: id, message: message.optional(), chat_join_request: joinRequest.optional() });
type Message = z.infer<typeof message>;
type JoinRequest = z.infer<typeof joinRequest>;
type Work = (env: Env) => Promise<void>;

/**
 * What an update asks for, or null. As an administrator the bot is sent everything written in the
 * chat; anything but its own commands is dropped here, unread by the rest and stored nowhere.
 */
function workOf(update: z.infer<typeof updateSchema>): Work | null {
  if (update.chat_join_request) {
    const request = update.chat_join_request;
    return (env) => decide(env, request);
  }
  const m = update.message;
  if (!m) return null;
  if (m.migrate_to_chat_id !== undefined) {
    const to = m.migrate_to_chat_id;
    return (env) => moveChat(env, m.chat.id, to);
  }
  const command = /^\/(start|connect|help)(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9_-]{1,64}))?\s*$/.exec(m.text ?? '');
  if (!command) return null;
  const [, name, value] = command;
  if (m.chat.type === 'private') {
    if (!m.from || m.from.is_bot || name === 'connect') return null;
    const account = m.from.id;
    return (env) => enter(env, m.chat.id, account, value);
  }
  if ((m.chat.type === 'group' || m.chat.type === 'supergroup') && value && name !== 'help') return (env) => connect(env, m, value);
  return null;
}

/**
 * Commands per account in this isolate and minute. Every answer costs a write and a call, and
 * anybody can open the bot. Kept in memory only: a counter in the database would be one more place
 * with somebody's account in it.
 */
const PER_MINUTE = 10;
let minute = 0;
const heard = new Map<number, number>();
function tooOften(account: number): boolean {
  const current = Math.floor(now() / 60);
  if (current !== minute || heard.size > 5_000) {
    minute = current;
    heard.clear();
  }
  const count = (heard.get(account) ?? 0) + 1;
  heard.set(account, count);
  return count > PER_MINUTE;
}

doors.post('/telegram/webhook', async (c) => {
  if (!telegramConfigured(c.env)) throw new ApiError('NOT_FOUND');
  const given = c.req.header('x-telegram-bot-api-secret-token') ?? '';
  if (!sameDigest(await sha256Hex(given), await sha256Hex(await webhookSecret(c.env)))) throw new ApiError('UNAUTHORIZED');
  const update = updateSchema.safeParse(await c.req.json().catch(() => null));
  const work = update.success ? workOf(update.data) : null;
  const { update_id: updateId, message: said } = update.data ?? {};
  // Accepted, so that Telegram does not send it again.
  if (!work || (said?.from && tooOften(said.from.id))) return ok(c, {});

  const first = await c.env.DB.prepare('INSERT INTO telegram_updates (update_id, day) VALUES (?1, ?2) ON CONFLICT DO NOTHING').bind(updateId, Math.floor(now() / DAY)).run();
  if (first.meta.changes !== 1) return ok(c, {});
  try {
    await work(c.env);
  } catch (error) {
    if (error instanceof TelegramRefused) {
      // Asking again would get the same answer.
      console.warn(JSON.stringify({ event: 'telegram_refused', status: error.status }));
      return ok(c, {});
    }
    // Anything else may pass. Telegram sends the update again after an error.
    await c.env.DB.prepare('DELETE FROM telegram_updates WHERE update_id = ?1').bind(updateId).run();
    throw error instanceof TelegramDown ? new ApiError('TELEGRAM_UNAVAILABLE') : error;
  }
  return ok(c, {});
});

const HELP = 'This bot lets members of a Saesame group into its Telegram group. Open your group on the Saesame site and choose “Join the Telegram group” to get a pass. The pass opens this chat by itself.';
const CHAT_TROUBLE = 'The bot cannot reach that Telegram group at the moment. Your pass was not used. Please tell the organiser.';
const NOT_VALID = 'That pass does not work. A pass works once and for 30 minutes, and only in the month it was made. Open your group on the Saesame site and make a new one.';

const groupName = async (env: Env, gateId: string): Promise<string> => {
  const row = await env.DB.prepare('SELECT policy FROM gates WHERE gate_id = ?1').bind(gateId).first<{ policy: string }>();
  return row ? (JSON.parse(row.policy) as Policy).name : 'the group';
};

/** The link that asks to join. Joining still needs the bot's yes, so it opens nothing by itself. */
async function linkOf(env: Env, door: Door): Promise<string> {
  if (door.invite_link) return door.invite_link;
  const made = await telegram<{ invite_link: string }>(env, 'createChatInviteLink', { chat_id: door.chat_id, name: 'Saesame members', creates_join_request: true });
  await env.DB.prepare('UPDATE doors SET invite_link = ?2 WHERE door_id = ?1').bind(door.door_id, made.invite_link).run();
  return made.invite_link;
}

/** Somebody opened the bot, normally with a pass. */
async function enter(env: Env, chatId: number, account: number, pass: string | undefined): Promise<void> {
  try {
    await usePass(env, chatId, account, pass);
  } catch (error) {
    // The bot was removed from the chat or lost a right. Nothing was used up before that shows.
    if (!(error instanceof TelegramRefused)) throw error;
    await say(env, chatId, CHAT_TROUBLE);
  }
}

async function usePass(env: Env, chatId: number, account: number, pass: string | undefined): Promise<void> {
  const month = monthOf(now());
  const passHash = pass ? await sha256Hex(pass) : '';
  const door = await env.DB.prepare('SELECT d.* FROM door_passes p JOIN doors d ON d.door_id = p.door_id WHERE p.pass_hash = ?1 AND p.month = ?2 AND p.expires_at > ?3')
    .bind(passHash, month, now())
    .first<Door>();
  if (!door) {
    // A pass that was used is unknown by now, so an account already let in is simply shown its way.
    const known = await env.DB.prepare('SELECT d.* FROM door_accounts a JOIN doors d ON d.door_id = a.door_id WHERE a.telegram_id = ?1 AND a.valid_month >= ?2 LIMIT 3').bind(account, month).all<Door>();
    if (!known.results.length) return say(env, chatId, pass ? NOT_VALID : HELP);
    for (const d of known.results) await say(env, chatId, `This account can be in the Telegram group of ${await groupName(env, d.gate_id)} for ${nameOf(month)}. Ask to join here: ${await linkOf(env, d)}`);
    return;
  }
  const name = await groupName(env, door.gate_id);
  const [member, joined, valid] = await Promise.all([
    memberOf(env, door.chat_id, account),
    env.DB.prepare('SELECT 1 AS one FROM door_joined WHERE door_id = ?1 AND telegram_id = ?2').bind(door.door_id, account).first(),
    env.DB.prepare('SELECT 1 AS one FROM door_accounts WHERE door_id = ?1 AND telegram_id = ?2 AND valid_month >= ?3').bind(door.door_id, account, month).first()
  ]);
  if (member.status === 'kicked') return say(env, chatId, `This account is banned from the Telegram group of ${name}. An administrator of that group has to lift the ban. Your pass was not used.`);
  // Somebody an administrator let in needs no pass, and is not the door's to remove later.
  if (isInChat(member) && !joined) return say(env, chatId, `This account is already in the Telegram group of ${name}. Your pass was not used.`);
  if (valid) return say(env, chatId, `This account can already be in the Telegram group of ${name} for ${nameOf(month)}. Your pass was not used.${isInChat(member) ? '' : ` Ask to join here: ${await linkOf(env, door)}`}`);

  const link = isInChat(member) ? null : await linkOf(env, door);
  // The account goes in first, while the pass still says which door it is for. Then the pass is
  // wiped, in the same transaction. Two accounts racing with one pass: the second finds nothing.
  const [let_in] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO door_accounts (door_id, telegram_id, valid_month) SELECT p.door_id, ?2, p.month FROM door_passes p WHERE p.pass_hash = ?1 AND p.month = ?3 AND p.expires_at > ?4
       ON CONFLICT (door_id, telegram_id) DO UPDATE SET valid_month = excluded.valid_month`
    ).bind(passHash, account, month, now()),
    env.DB.prepare('UPDATE door_passes SET pass_hash = NULL, expires_at = NULL WHERE pass_hash = ?1 AND month = ?2 AND expires_at > ?3').bind(passHash, month, now())
  ]);
  if (let_in!.meta.changes !== 1) return say(env, chatId, NOT_VALID);
  await say(
    env,
    chatId,
    link
      ? `This account can join the Telegram group of ${name} for ${nameOf(month)}. Ask to join here and the bot lets you in: ${link}\n\nPeople in that group see your Telegram account.`
      : `Renewed. This account can stay in the Telegram group of ${name} for ${nameOf(month)}.`
  );
}

/** Somebody asked to join. Requests that did not come through the door's own link are left to the administrators. */
async function decide(env: Env, request: JoinRequest): Promise<void> {
  const answer = (result: 'approve' | 'decline' | 'queue') =>
    request.query_id
      ? telegram(env, 'answerChatJoinRequestQuery', { chat_join_request_query_id: request.query_id, result })
      : result === 'queue'
        ? Promise.resolve(true)
        : telegram(env, `${result}ChatJoinRequest`, { chat_id: request.chat.id, user_id: request.from.id });
  const door = await env.DB.prepare('SELECT * FROM doors WHERE chat_id = ?1').bind(request.chat.id).first<Door>();
  if (!door || !door.invite_link || request.invite_link?.invite_link !== door.invite_link) return void (await answer('queue'));
  // Written before the answer: an account that is in without being listed could never be removed.
  const listed = await env.DB.prepare(
    `INSERT INTO door_joined (door_id, telegram_id) SELECT a.door_id, a.telegram_id FROM door_accounts a WHERE a.door_id = ?1 AND a.telegram_id = ?2 AND a.valid_month >= ?3
     ON CONFLICT (door_id, telegram_id) DO UPDATE SET telegram_id = excluded.telegram_id`
  )
    .bind(door.door_id, request.from.id, monthOf(now()))
    .run();
  if (listed.meta.changes === 1) return void (await answer('approve'));
  await answer('decline');
  await say(env, request.user_chat_id, `Only members can join the Telegram group of ${await groupName(env, door.gate_id)}. Open the group on the Saesame site, choose “Join the Telegram group” and use the pass you get there.`);
}

/** A chat became a supergroup and has a new number. Its links are made again. */
async function moveChat(env: Env, from: number, to: number): Promise<void> {
  await env.DB.prepare('UPDATE doors SET chat_id = ?2, invite_link = NULL WHERE chat_id = ?1').bind(from, to).run();
}

const missingRights = (m: ChatMember): string[] =>
  !isAdmin(m) ? ['make the bot an administrator'] : [...(m.can_invite_users ? [] : ['allow it to invite users']), ...(m.can_restrict_members ? [] : ['allow it to ban users'])];

/** An administrator posted the code an organiser was given. */
async function connect(env: Env, m: Message, code: string): Promise<void> {
  const codeHash = await sha256Hex(code);
  const chatId = m.chat.id;
  // Whoever made the code has to be in charge of the group still.
  const row = await env.DB.prepare(
    `SELECT c.gate_id, c.actor FROM door_codes c JOIN gates g ON g.gate_id = c.gate_id WHERE c.code_hash = ?1 AND c.expires_at > ?2
       AND (c.actor = 'owner' OR EXISTS (SELECT 1 FROM staff s WHERE s.staff_id = c.actor AND s.suspended_at IS NULL AND g.organiser_id = s.staff_id))`
  )
    .bind(codeHash, now())
    .first<{ gate_id: Hex; actor: string }>();
  // Silence for anything else, so that the bot cannot be made to post in a chat.
  if (!row) return;
  // An administrator who posts anonymously speaks as the chat itself.
  const byAdmin = m.sender_chat ? m.sender_chat.id === chatId : m.from !== undefined && !m.from.is_bot && isAdmin(await memberOf(env, chatId, m.from.id));
  if (!byAdmin) return say(env, chatId, 'Only an administrator of this chat can connect it.');
  const missing = missingRights(await memberOf(env, chatId, (await bot(env)).id));
  if (missing.length) return say(env, chatId, `Almost there. Please ${missing.join(' and ')}, then post the same line again.`);
  const { invite_link } = await telegram<{ invite_link: string }>(env, 'createChatInviteLink', { chat_id: chatId, name: 'Saesame members', creates_join_request: true });
  const doorId = `0x${await sha256Hex(randomToken())}`;
  const done = await env.DB.batch([
    env.DB.prepare('INSERT INTO doors (door_id, gate_id, chat_id, invite_link) SELECT ?2, d.gate_id, ?3, ?4 FROM door_codes d WHERE d.code_hash = ?1').bind(codeHash, doorId, chatId, invite_link),
    env.DB.prepare('DELETE FROM door_codes WHERE code_hash = ?1').bind(codeHash),
    env.DB.prepare(`INSERT INTO audit_log (at, actor, action, gate_id, detail) SELECT ?2, ?3, 'door.connect', d.gate_id, '' FROM doors d WHERE d.door_id = ?1`).bind(doorId, now(), row.actor)
  ]).catch(taken);
  if (!done || done[0]!.meta.changes !== 1) {
    await telegram(env, 'revokeChatInviteLink', { chat_id: chatId, invite_link }).catch(() => undefined);
    return say(env, chatId, 'This chat or that Saesame group is already connected. Disconnect it on the Saesame site first.');
  }
  const { username } = await telegram<{ username?: string }>(env, 'getChat', { chat_id: chatId });
  await say(
    env,
    chatId,
    `This chat now belongs to ${await groupName(env, row.gate_id)}. Members get in with a pass from the Saesame site.${username ? ' Careful: this chat is public, so anybody can join it without a pass. Make it private in its settings.' : ''}\n\nAs an administrator the bot is sent the messages written here. It reads its own commands only and stores nothing else.`
  );
}

// ---- administration ----

export const doorAdmin = new Hono<App>();

/** The state of the bot, for the owner. Everything but `configured` comes from Telegram now. */
doorAdmin.get('/telegram', async (c) => {
  only(c, 'owner');
  if (!telegramConfigured(c.env)) return ok(c, { configured: false });
  const [me, hook] = await withTelegram(async () => [await readBot(c.env), await telegram<{ url: string; pending_update_count: number; last_error_date?: number }>(c.env, 'getWebhookInfo')] as const);
  return ok(c, { configured: true, bot: me.username, listening: hook.url === webhookUrl(c.req.url), pending: hook.pending_update_count, lastErrorAt: hook.last_error_date ?? null });
});

/** Tells Telegram where to send updates, and what to send with them. Safe to repeat. */
doorAdmin.post('/telegram/webhook', async (c) => {
  const actor = only(c, 'owner');
  if (!telegramConfigured(c.env)) throw new ApiError('NOT_CONFIGURED');
  const me = await withTelegram(async () => {
    const found = await readBot(c.env);
    await telegram(c.env, 'setWebhook', {
      url: webhookUrl(c.req.url),
      secret_token: await webhookSecret(c.env),
      allowed_updates: ['message', 'chat_join_request'],
      max_connections: 5
    });
    return found;
  });
  await audit(c.env, actor.id, 'door.webhook', '', '');
  return ok(c, { bot: me.username }, 201);
});

const webhookUrl = (requested: string): string => `https://${new URL(requested).host}/v1/telegram/webhook`;

async function withTelegram<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TelegramDown || error instanceof TelegramRefused) throw new ApiError('TELEGRAM_UNAVAILABLE');
    throw error;
  }
}

/** Counts only: the organiser sees the accounts in Telegram, and the service adds nothing to that. */
doorAdmin.get('/gates/:gateId/door', async (c) => {
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
  if (!telegramConfigured(c.env)) return ok(c, { available: false, connected: false });
  const door = await c.env.DB.prepare('SELECT * FROM doors WHERE gate_id = ?1').bind(gateId).first<Door>();
  if (!door) return ok(c, { available: true, connected: false });
  const people = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM door_joined WHERE door_id = ?1').bind(door.door_id).first<{ n: number }>();
  const state = await (async () => {
    const [chat, me] = [await telegram<{ title?: string; username?: string }>(c.env, 'getChat', { chat_id: door.chat_id }), await memberOf(c.env, door.chat_id, (await bot(c.env)).id)];
    // Somebody may have revoked the link. Making another costs nothing, and old ones keep asking.
    return { title: chat.title ?? '', public: Boolean(chat.username), missing: missingRights(me) };
  })().catch((error: unknown) => {
    if (error instanceof TelegramDown) return { unreachable: true };
    if (error instanceof TelegramRefused) return { missing: ['add the bot to the chat again'] };
    throw error;
  });
  return ok(c, { available: true, connected: true, joined: people?.n ?? 0, ...state });
});

/** A code that connects one chat, once. Making another replaces it. */
doorAdmin.post('/gates/:gateId/door', async (c) => {
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
  if (!telegramConfigured(c.env)) throw new ApiError('NOT_CONFIGURED');
  if (await c.env.DB.prepare('SELECT 1 AS one FROM demo_sessions WHERE gate_id = ?1').bind(gateId).first()) throw new ApiError('INVALID_REQUEST');
  if (await c.env.DB.prepare('SELECT 1 AS one FROM doors WHERE gate_id = ?1').bind(gateId).first()) throw new ApiError('DOOR_CONNECTED');
  const { username } = await withTelegram(() => bot(c.env));
  const code = randomToken();
  const expiresAt = now() + CODE_SECONDS;
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM door_codes WHERE gate_id = ?1').bind(gateId),
    c.env.DB.prepare('INSERT INTO door_codes (code_hash, gate_id, actor, expires_at) VALUES (?1, ?2, ?3, ?4)').bind(await sha256Hex(code), gateId, c.get('actor').id, expiresAt)
  ]);
  return ok(c, { bot: username, command: `/connect@${username} ${code}`, addUrl: `https://t.me/${username}?startgroup=${code}&admin=invite_users+restrict_members`, expiresAt }, 201);
});

/** Forgets the chat and every account. People stay in the chat; nobody is removed. */
doorAdmin.post('/gates/:gateId/door/remove', async (c) => {
  const gateId = await gateFor(c, c.req.param('gateId'), 'manage');
  const door = await c.env.DB.prepare('SELECT * FROM doors WHERE gate_id = ?1').bind(gateId).first<Door>();
  if (!door) throw new ApiError('NOT_FOUND');
  await c.env.DB.batch([...forgetDoor(c.env, door.door_id), auditEntry(c.env, c.get('actor').id, 'door.remove', gateId, '')]);
  // Nobody would be let in through it any more. Failing to revoke it changes nothing.
  if (door.invite_link && telegramConfigured(c.env)) await telegram(c.env, 'revokeChatInviteLink', { chat_id: door.chat_id, invite_link: door.invite_link }).catch(() => undefined);
  return ok(c, { gateId });
});

const forgetDoor = (env: Env, doorId: string) =>
  ['door_joined', 'door_accounts', 'door_passes', 'doors'].map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE door_id = ?1`).bind(doorId));

// ---- the monthly round ----

/** Accounts let in by the bot whose month is over. */
const LAPSED = `SELECT j.telegram_id FROM door_joined j JOIN door_accounts a ON a.door_id = j.door_id AND a.telegram_id = j.telegram_id WHERE j.door_id = ?1 AND a.valid_month < ?2`;

/**
 * One bounded step: drop what is no longer needed, then for one door either remind people whose
 * month is over or, seven days after everybody was reminded, remove those who have not renewed.
 */
export async function tendDoors(env: Env): Promise<string> {
  const month = monthOf(now());
  await env.DB.batch([
    env.DB.prepare('DELETE FROM door_passes WHERE month < ?1 OR (pass_hash IS NOT NULL AND expires_at <= ?2)').bind(month, now()),
    env.DB.prepare('DELETE FROM door_codes WHERE expires_at <= ?1').bind(now()),
    env.DB.prepare('DELETE FROM telegram_updates WHERE day < ?1').bind(Math.floor(now() / DAY) - 1),
    env.DB.prepare('DELETE FROM door_joined WHERE EXISTS (SELECT 1 FROM door_accounts a WHERE a.door_id = door_joined.door_id AND a.telegram_id = door_joined.telegram_id AND a.valid_month < ?1)').bind(monthsBefore(month, FORGET_MONTHS)),
    // Never asked to join: nothing to remind or remove.
    env.DB.prepare('DELETE FROM door_accounts WHERE valid_month < ?1 AND NOT EXISTS (SELECT 1 FROM door_joined j WHERE j.door_id = door_accounts.door_id AND j.telegram_id = door_accounts.telegram_id)').bind(month)
  ]);
  if (!telegramConfigured(env)) return 'off';
  const door = await env.DB.prepare(
    `SELECT d.* FROM doors d WHERE EXISTS (SELECT 1 FROM door_joined j JOIN door_accounts a ON a.door_id = j.door_id AND a.telegram_id = j.telegram_id WHERE j.door_id = d.door_id AND a.valid_month < ?1)
       AND (d.reminded_month IS NOT ?1 OR d.reminded_at <= ?2) ORDER BY RANDOM() LIMIT 1`
  )
    .bind(month, now() - GRACE_SECONDS)
    .first<Door>();
  if (!door) return 'idle';
  try {
    // Renewing needs the chain and an open group. While either is missing, nobody loses anything.
    if ((await finalizedGate(env, rpc(env), door.gate_id)).paused) {
      await env.DB.prepare('UPDATE doors SET reminded_month = NULL, reminded_at = NULL, remind_cursor = NULL WHERE door_id = ?1').bind(door.door_id).run();
      return 'paused';
    }
    if (missingRights(await memberOf(env, door.chat_id, (await bot(env)).id)).length) return 'no-rights';
    return door.reminded_month === month ? await removeLapsed(env, door, month) : await remindLapsed(env, door, month);
  } catch (error) {
    if (error instanceof TelegramRefused && error.movedTo !== undefined) {
      await moveChat(env, door.chat_id, error.movedTo);
      return 'moved';
    }
    if (error instanceof TelegramDown || error instanceof TelegramRefused || error instanceof ApiError) return 'unreachable';
    throw error;
  }
}

async function remindLapsed(env: Env, door: Door, month: number): Promise<string> {
  const due = await env.DB.prepare(`${LAPSED} AND j.telegram_id > ?3 ORDER BY j.telegram_id LIMIT ${REMINDERS_PER_RUN}`).bind(door.door_id, month, door.remind_cursor ?? -1).all<{ telegram_id: number }>();
  const name = await groupName(env, door.gate_id);
  const save = (cursor: number) => env.DB.prepare('UPDATE doors SET remind_cursor = ?2 WHERE door_id = ?1').bind(door.door_id, cursor).run();
  let last = door.remind_cursor ?? -1;
  try {
    for (const { telegram_id: account } of due.results) {
      await say(env, account, `Your month in the Telegram group of ${name} is over. To stay for ${nameOf(month)}, open the group on the Saesame site and choose “Join the Telegram group” again within 7 days.`);
      last = account;
    }
  } finally {
    await save(last);
  }
  if (due.results.length === REMINDERS_PER_RUN) return `reminded=${due.results.length}`;
  // The seven days start when the last person was told, not on the first of the month.
  await env.DB.prepare('UPDATE doors SET reminded_month = ?2, reminded_at = ?3, remind_cursor = NULL WHERE door_id = ?1').bind(door.door_id, month, now()).run();
  return `reminded=${due.results.length} complete`;
}

async function removeLapsed(env: Env, door: Door, month: number): Promise<string> {
  const due = await env.DB.prepare(`${LAPSED} LIMIT ${REMOVALS_PER_RUN}`).bind(door.door_id, month).all<{ telegram_id: number }>();
  let removed = 0;
  for (const { telegram_id: account } of due.results) {
    const member = await memberOf(env, door.chat_id, account);
    // Asked again at the last moment: this account may have renewed while others were removed.
    const still = await env.DB.prepare(`${LAPSED} AND j.telegram_id = ?3`).bind(door.door_id, month, account).first();
    if (still && isInChat(member) && !isAdmin(member)) {
      // The ban ends by itself, so nobody stays banned if the second call is lost.
      await telegram(env, 'banChatMember', { chat_id: door.chat_id, user_id: account, until_date: now() + 60 });
      await telegram(env, 'unbanChatMember', { chat_id: door.chat_id, user_id: account, only_if_banned: true }).catch((error: unknown) => {
        // A basic group has no list of banned people to lift this from.
        if (!(error instanceof TelegramRefused)) throw error;
      });
      removed += 1;
    }
    await forgetLapsed(env, door.door_id, account, month);
  }
  return `removed=${removed}`;
}

/** Drops an account unless it has renewed. */
const forgetLapsed = (env: Env, doorId: string, account: number, month: number) =>
  env.DB.batch([
    env.DB.prepare('DELETE FROM door_accounts WHERE door_id = ?1 AND telegram_id = ?2 AND valid_month < ?3').bind(doorId, account, month),
    env.DB.prepare('DELETE FROM door_joined WHERE door_id = ?1 AND telegram_id = ?2 AND NOT EXISTS (SELECT 1 FROM door_accounts a WHERE a.door_id = ?1 AND a.telegram_id = ?2)').bind(doorId, account)
  ]);
