import type { Context } from 'hono';
import type { z } from 'zod';
import { ERRORS, type Envelope, type ErrorCode } from '@saesame/types';
import { ApiError, now, type Env } from './env.ts';

export type App = { Bindings: Env; Variables: { requestId: string } };

export function ok<T>(c: Context<App>, data: T, status: 200 | 201 | 202 = 200) {
  return c.json({ ok: true, data, requestId: c.get('requestId') } satisfies Envelope<T>, status);
}

export function failure(c: Context<App>, code: ErrorCode) {
  const [status, retryable, message] = ERRORS[code];
  return c.json({ ok: false, error: { code, message, retryable }, requestId: c.get('requestId') } satisfies Envelope<never>, status);
}

export async function body<T>(c: Context<App>, schema: z.ZodType<T>, maxBytes = 16 * 1024): Promise<T> {
  const text = await c.req.text();
  if (text.length > maxBytes) throw new ApiError('INVALID_REQUEST');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ApiError('INVALID_REQUEST');
  }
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
