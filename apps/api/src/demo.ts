/**
 * Guided demo sessions. Each visitor gets a gate of their own, filled with fictional members and
 * the commitment of a credential their browser has just generated. Its root, epoch and action are
 * separate on chain, so nothing one visitor does can change what another sees.
 *
 * These routes need no admin token, so they can do very little: create a gate from the fixed
 * template below, report on it, and remove the caller's own member from it.
 *
 * Creation costs gas, and visitors are anonymous, so it is admitted in two separate lanes. The
 * public lane asks for proof of work and has its own limits, which anyone can use up. The reserved
 * lane takes a single-use pass the operator hands to reviewers, has its own count and its own part
 * of the relayer budget, and nothing done in the public lane consumes either. Neither looks at an
 * IP address or a browser.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { admissionWork, commitment as memberCommitment, MAX_MEMBERS, type AdmissionWork } from '@saesame/types';
import type { Hex } from 'viem';
import { ApiError, now, randomHex, sameDigest, sha256Hex, type Env } from './env.ts';
import { admit, countIn } from './admission.ts';
import { allowedOrigins, createGate, publishNextEpoch } from './gates.ts';
import { PUBLICATIONS } from './library.ts';
import { bearer, body, ok, rateLimit, type App } from './http.ts';
import { pump, remainingBudget } from './relayer.ts';

export const demo = new Hono<App>();

/** Fictional members around the visitor, so the group is not a group of one. */
const FICTIONAL_MEMBERS = 19;
/** How long a practice membership can be managed: its ticket register runs as long. */
export const SESSION_SECONDS = 7 * 86_400;
// The public lane. The hourly limit means a burst holds newcomers up only until the hour ends.
export const PUBLIC_PER_MINUTE = 10;
export const PUBLIC_PER_HOUR = 60;
// With the reserved lane, within the free daily allowance for queue operations.
export const PUBLIC_PER_DAY = 200;
export const RESERVED_PER_DAY = 100;
export const PUBLIC_WORK_BITS = 19;
/** Generous upper bound for one session's transactions at testnet gas prices. */
const SESSION_GAS_WEI = 200_000_000_000_000n;
/** Budget that anonymous demo sessions can never use, so members' gates keep working. */
const DEMO_RESERVE_WEI = 5_000_000_000_000_000n;
/** Further budget the public lane can never use: about thirty reserved sessions. */
const PASS_RESERVE_WEI = 30n * SESSION_GAS_WEI;

const NOTES = `Field notes for members

You are reading this because your browser showed that it holds one of the credentials in this group, without saying which.

The service received a zero-knowledge membership proof, a one-time challenge and a value that is different every time. It did not receive your secret, your position in the group, a wallet address or a name.

It reached the service through the Nym mixnet, so the address it came from is a mixnet exit, not yours.

This gate exists for your demo session only. Its members are fictional, and nothing here has any value.`;

const sessionRequest = z.strictObject({
  commitment: memberCommitment,
  tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
  work: admissionWork.optional(),
  pass: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional()
});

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

/** Takes a place in one lane, or throws. Returns how to give a reserved place back. */
async function claimPlace(env: Env, pass: string | undefined, work: AdmissionWork | undefined): Promise<() => Promise<unknown>> {
  if (pass === undefined) {
    await admit(env, 'demo', { free: 0, paid: PUBLIC_PER_MINUTE, bits: PUBLIC_WORK_BITS }, work);
    if ((await countIn(env, 'demo-hour', 3_600)) > PUBLIC_PER_HOUR) throw new ApiError('RATE_LIMITED');
    if ((await countIn(env, 'demo-day', 86_400)) > PUBLIC_PER_DAY) throw new ApiError('RATE_LIMITED');
    if ((await remainingBudget(env)) < DEMO_RESERVE_WEI + PASS_RESERVE_WEI + SESSION_GAS_WEI) throw new ApiError('BUDGET_EXHAUSTED');
    return async () => {};
  }
  const hash = await sha256Hex(pass);
  const at = now();
  // One request wins a pass, however many arrive with it.
  const claimed = await env.DB.prepare('UPDATE demo_passes SET used_at = ?2 WHERE pass_hash = ?1 AND used_at IS NULL AND expires_at > ?2').bind(hash, at).run();
  if (claimed.meta.changes !== 1) throw new ApiError('PASS_INVALID');
  const release = () => env.DB.prepare('UPDATE demo_passes SET used_at = NULL WHERE pass_hash = ?1 AND used_at = ?2').bind(hash, at).run();
  try {
    if ((await countIn(env, 'demo-reserved', 86_400)) > RESERVED_PER_DAY) throw new ApiError('RATE_LIMITED');
    if ((await remainingBudget(env)) < DEMO_RESERVE_WEI + SESSION_GAS_WEI) throw new ApiError('BUDGET_EXHAUSTED');
  } catch (error) {
    await release();
    throw error;
  }
  return release;
}

demo.post('/sessions', async (c) => {
  const input = await body(c, sessionRequest);
  const commitment = BigInt(input.commitment);
  // Repeating a request whose answer was lost returns that session, and takes no new place or pass.
  const existing = await c.env.DB.prepare('SELECT session_id, gate_id, action_id, expires_at FROM demo_sessions WHERE token_hash = ?1 AND commitment = ?2 AND expires_at > ?3')
    .bind(input.tokenHash, commitment.toString(), now())
    .first<{ session_id: string; gate_id: string; action_id: string; expires_at: number }>();
  if (existing) return ok(c, { sessionId: existing.session_id, gateId: existing.gate_id, actionId: existing.action_id, expiresAt: existing.expires_at }, 202);
  const release = await claimPlace(c.env, input.pass, input.work);

  const sessionId = randomHex(16).slice(2);
  const audiences = allowedOrigins(c.env);
  // The library's publications are granted to the library alone, where it is configured.
  const library = c.env.LIBRARY_ORIGIN && audiences.includes(c.env.LIBRARY_ORIGIN) ? [c.env.LIBRARY_ORIGIN] : audiences;
  const createdAt = now();
  const expiresAt = createdAt + SESSION_SECONDS;
  try {
    const gate = await createGate(
      c.env,
      {
        name: `demo-${sessionId}`,
        title: 'Practice room',
        issuerStatement: 'A practice gate for one demo session. Every member is fictional.',
        audiences,
        members: shuffle([commitment, ...Array.from({ length: Math.min(FICTIONAL_MEMBERS, MAX_MEMBERS - 1) }, fictionalMember)]),
        // Field notes first: it is the one document the guided demo reads.
        resources: [{ id: 'field-notes', title: 'Field notes for members', body: NOTES, audiences }, ...PUBLICATIONS.map((p) => ({ ...p, audiences: library }))],
        actions: [{ name: `practice-ticket-${sessionId}`, title: 'Practice ticket', deadline: createdAt + 7 * 86_400, capacity: 3 }]
      },
      // With the gate, so a session never exists without its gate or the reverse.
      ({ gateId, actionIds }) => [
        c.env.DB.prepare('INSERT INTO demo_sessions (session_id, token_hash, gate_id, action_id, commitment, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
          .bind(sessionId, input.tokenHash, gateId, actionIds[0], commitment.toString(), createdAt, expiresAt)
      ]
    );
    c.executionCtx.waitUntil(pump(c.env).catch(() => undefined));
    return ok(c, { sessionId, gateId: gate.gateId, actionId: gate.actionIds[0]!, expiresAt }, 202);
  } catch (error) {
    await release();
    throw error;
  }
});

async function session(env: Env, id: string, token: string): Promise<Session> {
  const row = await env.DB.prepare('SELECT * FROM demo_sessions WHERE session_id = ?1').bind(id).first<Session>();
  if (!row || !sameDigest(row.token_hash, await sha256Hex(token)) || row.expires_at <= now()) throw new ApiError('NOT_FOUND');
  return row;
}

demo.get('/sessions/:sessionId', async (c) => {
  const row = await session(c.env, c.req.param('sessionId'), bearer(c));
  // Per session, so one visitor polling hard cannot stop another from seeing their own progress.
  await rateLimit(c.env, `demo-status:${row.session_id}`, 90);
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
  const published = await publishNextEpoch(c.env, row.gate_id, 'member.revoke', {
    revoke: [row.commitment],
    alongside: ({ sql, operationId }) => [c.env.DB.prepare(`UPDATE demo_sessions SET revoked_at = ?3 WHERE session_id = ?2 AND ${sql}`).bind(operationId, row.session_id, now())]
  });
  c.executionCtx.waitUntil(pump(c.env).catch(() => undefined));
  return ok(c, { operationId: published.operationId, epoch: published.epoch }, 202);
});

/** A week after expiry the off-chain copy goes. What happened on chain stays there. */
export async function purgeDemoSessions(env: Env): Promise<number> {
  const rows = await env.DB.prepare('SELECT session_id, gate_id FROM demo_sessions WHERE expires_at < ?1 ORDER BY expires_at LIMIT 10')
    .bind(now() - 7 * 86_400)
    .all<{ session_id: string; gate_id: string }>();
  for (const { session_id, gate_id } of rows.results) {
    const stored = await env.DB.prepare('SELECT object_key FROM epochs WHERE gate_id = ?1 UNION ALL SELECT object_key FROM resources WHERE gate_id = ?1')
      .bind(gate_id)
      .all<{ object_key: string }>();
    await env.CONTENT.delete(stored.results.map((s) => s.object_key));
    await env.DB.batch(
      ['resources', 'issuer_members', 'epochs', 'gate_health', 'gates']
        .map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE gate_id = ?1`).bind(gate_id))
        .concat(env.DB.prepare('DELETE FROM demo_sessions WHERE session_id = ?1').bind(session_id))
    );
  }
  return rows.results.length;
}
