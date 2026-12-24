import type { Context } from 'hono';
import type { z } from 'zod';
import { ERRORS, type AdmissionPuzzle, type Envelope, type ErrorCode } from '@saesame/types';
import type { Actor } from './access.ts';
import { ApiError, now, type Env } from './env.ts';

/** `actor` is set on the issuer routes only, before any of them runs. */
export type App = { Bindings: Env; Variables: { requestId: string; actor: Actor } };

export function ok<T>(c: Context<App>, data: T, status: 200 | 201 | 202 = 200) {
  return c.json({ ok: true, data, requestId: c.get('requestId') } satisfies Envelope<T>, status);
}

export function failure(c: Context<App>, code: ErrorCode, admission?: AdmissionPuzzle) {
  const [status, retryable, message] = ERRORS[code];
  return c.json({ ok: false, error: { code, message, retryable, ...(admission ? { admission } : {}) }, requestId: c.get('requestId') } satisfies Envelope<never>, status);
}

/**
 * `outdated` recognises a request an older client would send, so it is told to upgrade instead of
 * only that the request is invalid.
 */
export async function body<T>(c: Context<App>, schema: z.ZodType<T>, maxBytes = 16 * 1024, outdated?: (value: Record<string, unknown>) => boolean): Promise<T> {
  const text = await c.req.text();
  if (text.length > maxBytes) throw new ApiError('INVALID_REQUEST');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ApiError('INVALID_REQUEST');
  }
  if (outdated && typeof value === 'object' && value !== null && outdated(value as Record<string, unknown>)) throw new ApiError('CLIENT_UPGRADE_REQUIRED');
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiError('INVALID_REQUEST');
  return parsed.data;
}

export const bearer = (c: Context<App>): string => {
  const match = /^Bearer ([A-Za-z0-9._-]{20,2048})$/.exec(c.req.header('authorization') ?? '');
  if (!match) throw new ApiError('UNAUTHORIZED');
  return match[1]!;
};

/** A shared per-gate budget per minute. Deliberately not keyed on the holder or an IP address. */
export async function rateLimit(env: Env, key: string, perMinute: number): Promise<void> {
  const minute = Math.floor(now() / 60);
  const row = await env.DB.prepare(
    `INSERT INTO rate_counters (bucket, count, expires_at) VALUES (?1, 1, ?2)
     ON CONFLICT (bucket) DO UPDATE SET count = count + 1 RETURNING count`
  )
    .bind(`${key}:${minute}`, (minute + 2) * 60)
    .first<{ count: number }>();
  if ((row?.count ?? 0) > perMinute) throw new ApiError('RATE_LIMITED');
}
