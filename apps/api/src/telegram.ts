/**
 * The Telegram Bot API, called directly from the Worker: an approved exception to the rule that
 * traffic goes through Nym. These calls are about Telegram accounts and never carry a proof, a
 * nullifier, a card or an address of a member's browser. See docs/EXCEPTIONS.md.
 *
 * The bot token is part of every address, so no address and no error text of a call is ever logged.
 */
import { ApiError, type Env } from './env.ts';

const API = 'https://api.telegram.org';
const TOKEN = /^(\d{5,20}):[A-Za-z0-9_-]{30,}$/;

/** Without the switch or a token there is no door, and every other part of the service works as before. */
export const telegramConfigured = (env: Env): boolean => env.TELEGRAM_DOOR === 'on' && TOKEN.test(env.TELEGRAM_BOT_TOKEN?.trim() ?? '');

/** Telegram answered and refused: the bot was removed, the person blocked it, a right is missing. */
export class TelegramRefused extends Error {
  constructor(readonly status: number, readonly description: string, readonly movedTo?: number) {
    super(`telegram refused ${status}`);
  }
}

/** Telegram could not be reached, is failing or asks for a pause. Nothing was decided. */
export class TelegramDown extends Error {
  constructor() {
    super('telegram down');
  }
}

interface Reply {
  ok?: boolean;
  result?: unknown;
  error_code?: number;
  description?: string;
  parameters?: { migrate_to_chat_id?: number };
}

export async function telegram<T = true>(env: Env, method: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!telegramConfigured(env)) throw new ApiError('NOT_CONFIGURED');
  let reply: Reply;
  try {
    const response = await fetch(`${API}/bot${env.TELEGRAM_BOT_TOKEN!.trim()}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(8_000)
    });
    reply = (await response.json()) as Reply;
  } catch {
    throw new TelegramDown();
  }
  if (reply.ok === true) return reply.result as T;
  const status = reply.error_code ?? 500;
  if (status === 429 || status >= 500) throw new TelegramDown();
  throw new TelegramRefused(status, reply.description ?? '', reply.parameters?.migrate_to_chat_id);
}

export interface Bot {
  id: number;
  username: string;
}

/** The bot's own id is the first part of its token. */
const botId = (env: Env): number => Number(TOKEN.exec(env.TELEGRAM_BOT_TOKEN!.trim())![1]);

/** Asks Telegram who the bot is and remembers the answer. */
export async function readBot(env: Env): Promise<Bot> {
  const me = await telegram<{ id: number; username?: string }>(env, 'getMe');
  if (!me.username || !/^[A-Za-z0-9_]{4,32}$/.test(me.username)) throw new TelegramDown();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM telegram_bot WHERE bot_id <> ?1').bind(me.id),
    env.DB.prepare('INSERT INTO telegram_bot (bot_id, username) VALUES (?1, ?2) ON CONFLICT (bot_id) DO UPDATE SET username = ?2').bind(me.id, me.username)
  ]);
  return { id: me.id, username: me.username };
}

/** From memory if the token still belongs to the bot remembered. */
export async function bot(env: Env): Promise<Bot> {
  const row = await env.DB.prepare('SELECT bot_id, username FROM telegram_bot WHERE bot_id = ?1').bind(botId(env)).first<{ bot_id: number; username: string }>();
  return row ? { id: row.bot_id, username: row.username } : readBot(env);
}

/** What Telegram sends back with every update. Follows from the token, so there is nothing more to keep. */
export async function webhookSecret(env: Env): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.TELEGRAM_BOT_TOKEN!.trim()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('saesame.telegram.webhook.v1'));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type MemberStatus = 'creator' | 'administrator' | 'member' | 'restricted' | 'left' | 'kicked';
export interface ChatMember {
  status: MemberStatus;
  is_member?: boolean;
  can_invite_users?: boolean;
  can_restrict_members?: boolean;
}

export const isAdmin = (m: ChatMember): boolean => m.status === 'creator' || m.status === 'administrator';
export const isInChat = (m: ChatMember): boolean => isAdmin(m) || m.status === 'member' || (m.status === 'restricted' && m.is_member === true);

/** Telegram answers "user not found" for an account that was never in the chat or no longer exists. */
export async function memberOf(env: Env, chatId: number, userId: number): Promise<ChatMember> {
  try {
    return await telegram<ChatMember>(env, 'getChatMember', { chat_id: chatId, user_id: userId });
  } catch (error) {
    if (error instanceof TelegramRefused && error.status === 400 && /(user|member|participant)[ _](id )?(not found|invalid)|USER_ID_INVALID|PARTICIPANT_ID_INVALID/i.test(error.description)) return { status: 'left' };
    throw error;
  }
}

/** Sends plain text. Somebody who blocked the bot is not told, and that is not a failure. */
export async function say(env: Env, chatId: number, text: string): Promise<void> {
  try {
    await telegram(env, 'sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true } });
  } catch (error) {
    if (!(error instanceof TelegramRefused)) throw error;
  }
}
