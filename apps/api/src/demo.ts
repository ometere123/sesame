/**
 * Guided demo sessions. Each visitor gets a gate of their own, filled with fictional members and
 * the commitment of a credential their browser has just generated. Its root, epoch and action are
 * separate on chain, so nothing one visitor does can change what another sees.
 *
 * These routes need no admin token, so they can do very little: create a gate from the fixed
 * template below, report on it, and remove the caller's own member from it. Creation is limited
 * globally (never by IP address) and stops before the relayer budget runs out.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { commitment as memberCommitment, MAX_MEMBERS } from '@saesame/types';
import type { Hex } from 'viem';
import { ApiError, now, randomHex, sameDigest, sha256Hex, type Env } from './env.ts';
import { allowedOrigins, assertNoPendingUpdate, createGate, publishNextEpoch } from './gates.ts';
import { bearer, body, ok, rateLimit, type App } from './http.ts';
import { pump, remainingBudget } from './relayer.ts';

export const demo = new Hono<App>();

/** Fictional members around the visitor, so the group is not a group of one. */
const FICTIONAL_MEMBERS = 19;
export const SESSION_SECONDS = 2 * 3600;
// Never by IP address. The hourly limit means a burst can only hold newcomers up until the hour ends.
const PER_MINUTE = 10;
const PER_HOUR = 60;
// Kept within the free daily allowance for queue operations as well as the relayer budget.
const PER_DAY = 250;
/** Generous upper bound for one session's transactions at testnet gas prices. */
const SESSION_GAS_WEI = 200_000_000_000_000n;
/** Budget that anonymous demo sessions can never use, so members' gates keep working. */
const DEMO_RESERVE_WEI = 5_000_000_000_000_000n;

const NOTES = `Field notes for members

You are reading this because your browser showed that it holds one of the credentials in this group, without saying which.

The service received a zero-knowledge membership proof, a one-time challenge and a value that is different every time. It did not receive your secret, your position in the group, a wallet address or a name.

It reached the service through the Nym mixnet, so the address it came from is a mixnet exit, not yours.

This gate exists for your demo session only. Its members are fictional, and nothing here has any value.`;

const sessionRequest = z.strictObject({ commitment: memberCommitment, tokenHash: z.string().regex(/^[0-9a-f]{64}$/) });

interface Session {
  session_id: string;
  token_hash: string;
  gate_id: Hex;
  action_id: Hex;
  commitment: string;
  expires_at: number;
  revoked_at: number | null;
}

/** 248 random bits: below the proof field, and no one holds a secret for it. */
const fictionalMember = () => BigInt(randomHex(31));

function shuffle<T>(values: T[]): T[] {
  for (let i = values.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0]! % (i + 1);
    [values[i], values[j]] = [values[j]!, values[i]!];
  }
  return values;
}

async function windowLimit(env: Env, key: string, seconds: number, limit: number): Promise<void> {
  const window = Math.floor(now() / seconds);
  const row = await env.DB.prepare(
    `INSERT INTO rate_counters (bucket, count, expires_at) VALUES (?1, 1, ?2)
     ON CONFLICT (bucket) DO UPDATE SET count = count + 1 RETURNING count`
  )
    .bind(`${key}:${window}`, (window + 1) * seconds)
    .first<{ count: number }>();
  if ((row?.count ?? 0) > limit) throw new ApiError('RATE_LIMITED');
}

demo.post('/sessions', async (c) => {
  const input = await body(c, sessionRequest);
  const commitment = BigInt(input.commitment);
  await rateLimit(c.env, 'demo', PER_MINUTE);
  await windowLimit(c.env, 'demo-hour', 3_600, PER_HOUR);
  await windowLimit(c.env, 'demo-day', 86_400, PER_DAY);
  if ((await remainingBudget(c.env)) < DEMO_RESERVE_WEI + SESSION_GAS_WEI) throw new ApiError('BUDGET_EXHAUSTED');

  const sessionId = randomHex(16).slice(2);
  const audiences = allowedOrigins(c.env);
  const createdAt = now();
  const gate = await createGate(c.env, {
    name: `demo-${sessionId}`,
    title: 'Practice room',
    issuerStatement: 'A practice gate for one demo session. Every member is fictional.',
    audiences,
    members: shuffle([commitment, ...Array.from({ length: Math.min(FICTIONAL_MEMBERS, MAX_MEMBERS - 1) }, fictionalMember)]),
    resources: [{ id: 'field-notes', title: 'Field notes for members', body: NOTES, audiences }],
    actions: [{ name: `practice-ticket-${sessionId}`, title: 'Practice ticket', deadline: createdAt + 7 * 86_400, capacity: 3 }]
  });
  const expiresAt = createdAt + SESSION_SECONDS;
  await c.env.DB.prepare(
    'INSERT INTO demo_sessions (session_id, token_hash, gate_id, action_id, commitment, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)'
  )
    .bind(sessionId, input.tokenHash, gate.gateId, gate.actionIds[0], commitment.toString(), createdAt, expiresAt)
    .run();
  c.executionCtx.waitUntil(pump(c.env).catch(() => undefined));
  return ok(c, { sessionId, gateId: gate.gateId, actionId: gate.actionIds[0]!, expiresAt }, 202);
});

async function session(env: Env, id: string, token: string): Promise<Session> {
  const row = await env.DB.prepare('SELECT * FROM demo_sessions WHERE session_id = ?1').bind(id).first<Session>();
  if (!row || !sameDigest(row.token_hash, await sha256Hex(token)) || row.expires_at <= now()) throw new ApiError('NOT_FOUND');
  return row;
}

demo.get('/sessions/:sessionId', async (c) => {
  const row = await session(c.env, c.req.param('sessionId'), bearer(c));
  await rateLimit(c.env, 'demo-status', 600);
  const operations = await c.env.DB.prepare('SELECT kind, status, tx_hash, reason FROM operations WHERE gate_id = ?1 ORDER BY seq')
    .bind(row.gate_id)
    .all<{ kind: string; status: string; tx_hash: string | null; reason: string | null }>();
  const open = operations.results.filter((o) => o.status !== 'confirmed' && o.status !== 'rejected');
  // A waiting visitor moves the queue along; the lease makes concurrent calls harmless.
  if (open.length) c.executionCtx.waitUntil(pump(c.env).catch(() => undefined));
  const failed = operations.results.some((o) => o.status === 'rejected' && o.kind !== 'redeem');
  const stage = failed
    ? 'failed'
    : open.some((o) => o.kind === 'create_gate' || o.kind === 'register_action')
      ? 'creating'
      : row.revoked_at === null
        ? 'ready'
        : open.some((o) => o.kind === 'advance_root')
          ? 'revoking'
          : 'revoked';
  return ok(c, {
    sessionId: row.session_id,
    gateId: row.gate_id,
    actionId: row.action_id,
    expiresAt: row.expires_at,
    stage,
    operations: operations.results.map((o) => ({ kind: o.kind, status: o.status, ...(o.tx_hash ? { txHash: o.tx_hash } : {}), ...(o.reason ? { reason: o.reason } : {}) }))
  });
});

/** Removes the visitor's own credential from their own gate and publishes the next epoch. */
demo.post('/sessions/:sessionId/revoke', async (c) => {
  const row = await session(c.env, c.req.param('sessionId'), bearer(c));
  if (row.revoked_at !== null) throw new ApiError('NOT_FOUND');
  await assertNoPendingUpdate(c.env, row.gate_id);
  const claim = await c.env.DB.prepare('UPDATE demo_sessions SET revoked_at = ?2 WHERE session_id = ?1 AND revoked_at IS NULL').bind(row.session_id, now()).run();
  if (claim.meta.changes !== 1) throw new ApiError('UPDATE_IN_PROGRESS');
  try {
    await c.env.DB.prepare('UPDATE issuer_members SET revoked_epoch = 2 WHERE gate_id = ?1 AND commitment = ?2').bind(row.gate_id, row.commitment).run();
    const published = await publishNextEpoch(c.env, row.gate_id, 'member.revoke');
    c.executionCtx.waitUntil(pump(c.env).catch(() => undefined));
    return ok(c, { operationId: published.operationId, epoch: published.epoch }, 202);
  } catch (error) {
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE demo_sessions SET revoked_at = NULL WHERE session_id = ?1').bind(row.session_id),
      c.env.DB.prepare('UPDATE issuer_members SET revoked_epoch = NULL WHERE gate_id = ?1 AND commitment = ?2').bind(row.gate_id, row.commitment)
    ]);
    throw error;
  }
});

/** A week after expiry the off-chain copy goes. What happened on chain stays there. */
export async function purgeDemoSessions(env: Env): Promise<number> {
  const rows = await env.DB.prepare('SELECT session_id, gate_id FROM demo_sessions WHERE expires_at < ?1 ORDER BY expires_at LIMIT 10')
    .bind(now() - 7 * 86_400)
    .all<{ session_id: string; gate_id: string }>();
  for (const { session_id, gate_id } of rows.results) {
    const snapshots = await env.DB.prepare('SELECT object_key FROM epochs WHERE gate_id = ?1').bind(gate_id).all<{ object_key: string }>();
    const keys = [...snapshots.results.map((s) => s.object_key), `content/${gate_id}/field-notes`];
    await env.CONTENT.delete(keys);
    await env.DB.batch(
      ['resources', 'issuer_members', 'epochs', 'gate_health', 'gates']
        .map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE gate_id = ?1`).bind(gate_id))
        .concat(env.DB.prepare('DELETE FROM demo_sessions WHERE session_id = ?1').bind(session_id))
    );
  }
  return rows.results.length;
}
