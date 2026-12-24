// A stand-in for api.telegram.org that keeps chats, members and join requests the way the Bot API
// documents them. The real webhook needs a public deployment, so nothing here shows that Telegram
// itself accepts these calls; it shows what this service does with what the documentation says.
import { API, type Stack } from './stack.ts';

export const BOT = { id: 7000000001, username: 'saesame_door_bot' };
export const TOKEN = `${BOT.id}:${'A'.repeat(35)}`;

interface Member { status: string; is_member?: boolean; can_invite_users?: boolean; can_restrict_members?: boolean }
interface Chat { type: 'group' | 'supergroup'; title: string; username?: string; members: Map<number, Member>; banned: Set<number>; links: Map<string, { join: boolean; revoked: boolean }>; requests: Set<number> }
interface Call { method: string; params: Record<string, unknown> }

export function fakeTelegram() {
  const chats = new Map<number, Chat>();
  const calls: Call[] = [];
  /** Accounts that blocked the bot. */
  const blocked = new Set<number>();
  const state = { down: false, busy: false, failing: '', webhook: null as null | { url: string; secret_token: string; allowed_updates: string[] } };
  let links = 0;
  let updates = 1000;

  const refuse = (error_code: number, description: string) => Response.json({ ok: false, error_code, description }, { status: error_code });
  const admin = (chat: Chat, right: 'can_invite_users' | 'can_restrict_members') => chat.members.get(BOT.id)?.status === 'administrator' && chat.members.get(BOT.id)?.[right] === true;

  const answer = async (request: Request): Promise<Response> => {
    const match = /^\/bot([^/]+)\/(\w+)$/.exec(new URL(request.url).pathname);
    if (!match || match[1] !== TOKEN) return refuse(401, 'Unauthorized');
    const method = match[2]!;
    const p = JSON.parse((await request.text()) || '{}') as Record<string, unknown>;
    calls.push({ method, params: p });
    if (state.down || state.failing === method) return new Response('Bad Gateway', { status: 502 });
    if (state.busy) return Response.json({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 5', parameters: { retry_after: 5 } }, { status: 429 });
    const ok = (result: unknown = true) => Response.json({ ok: true, result });

    if (method === 'getMe') return ok({ id: BOT.id, is_bot: true, first_name: 'Door', username: BOT.username, can_join_groups: true });
    if (method === 'setWebhook') return (state.webhook = p as unknown as NonNullable<typeof state.webhook>), ok();
    if (method === 'getWebhookInfo') return ok({ url: state.webhook?.url ?? '', has_custom_certificate: false, pending_update_count: 0 });
    if (method === 'answerChatJoinRequestQuery') return ok();
    if (method === 'sendMessage') {
      if (blocked.has(p.chat_id as number)) return refuse(403, 'Forbidden: bot was blocked by the user');
      return ok({ message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text });
    }
    const chat = chats.get(p.chat_id as number);
    if (!chat) return refuse(400, 'Bad Request: chat not found');
    if (!chat.members.has(BOT.id)) return refuse(403, 'Forbidden: bot was kicked from the supergroup chat');
    const user = p.user_id as number;
    switch (method) {
      case 'getChat':
        return ok({ id: p.chat_id, type: chat.type, title: chat.title, ...(chat.username ? { username: chat.username } : {}) });
      case 'getChatMember': {
        if (chat.banned.has(user)) return ok({ status: 'kicked', user: { id: user }, until_date: 0 });
        const member = chat.members.get(user);
        return member ? ok({ ...member, user: { id: user } }) : refuse(400, 'Bad Request: user not found');
      }
      case 'createChatInviteLink': {
        if (!admin(chat, 'can_invite_users')) return refuse(400, 'Bad Request: not enough rights to manage chat invite link');
        const invite_link = `https://t.me/+link${(links += 1)}`;
        chat.links.set(invite_link, { join: p.creates_join_request === true, revoked: false });
        return ok({ invite_link, creates_join_request: p.creates_join_request, is_primary: false, is_revoked: false });
      }
      case 'revokeChatInviteLink':
        if (!chat.links.has(p.invite_link as string)) return refuse(400, 'Bad Request: INVITE_HASH_EXPIRED');
        chat.links.get(p.invite_link as string)!.revoked = true;
        return ok({ invite_link: p.invite_link, is_revoked: true });
      case 'approveChatJoinRequest':
      case 'declineChatJoinRequest':
        if (!admin(chat, 'can_invite_users')) return refuse(400, 'Bad Request: not enough rights');
        if (!chat.requests.delete(user)) return refuse(400, 'Bad Request: HIDE_REQUESTER_MISSING');
        if (method.startsWith('approve')) chat.members.set(user, { status: 'member' });
        return ok();
      case 'banChatMember': {
        if (!admin(chat, 'can_restrict_members')) return refuse(400, 'Bad Request: not enough rights to restrict/unrestrict chat member');
        if (['creator', 'administrator'].includes(chat.members.get(user)?.status ?? '')) return refuse(400, 'Bad Request: user is an administrator of the chat');
        chat.members.delete(user);
        if (chat.type === 'supergroup') chat.banned.add(user);
        return ok();
      }
      case 'unbanChatMember':
        if (chat.type !== 'supergroup') return refuse(400, 'Bad Request: method is available for supergroup and channel chats only');
        if (!chat.banned.delete(user) && p.only_if_banned !== true) chat.members.delete(user);
        return ok();
      default:
        return refuse(404, 'Not Found');
    }
  };

  return {
    outbound: { 'api.telegram.org': answer },
    state,
    calls,
    chats,
    blocked,
    /** Everything sent to this account or chat, oldest first. */
    said: (chatId: number) => calls.filter((c) => c.method === 'sendMessage' && c.params.chat_id === chatId).map((c) => String(c.params.text)),
    chat(id: number, members: Record<number, string>, more: Partial<Chat> = {}) {
      const chat: Chat = { type: 'supergroup', title: 'Harbour chat', members: new Map(Object.entries(members).map(([k, status]) => [Number(k), { status }])), banned: new Set(), links: new Map(), requests: new Set(), ...more };
      chats.set(id, chat);
      return chat;
    },
    /** Delivers an update the way Telegram does, with the secret given to setWebhook. */
    deliver: (stack: Stack, update: Record<string, unknown>, headers?: Record<string, string>) =>
      stack.call('POST', '/v1/telegram/webhook', {
        body: { update_id: (updates += 1), ...update },
        headers: headers ?? (state.webhook ? { 'x-telegram-bot-api-secret-token': state.webhook.secret_token } : {})
      }),
    /** The address updates would be sent to. */
    expectedUrl: `${API}/v1/telegram/webhook`
  };
}

export type FakeTelegram = ReturnType<typeof fakeTelegram>;
