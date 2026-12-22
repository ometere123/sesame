/**
 * Who gets served when a shared resource is contested. Holders are anonymous on purpose and share
 * mixnet exits, so nothing here looks at an address, a browser or an identity. Instead each
 * resource has two lanes per minute: the first requests need nothing, and beyond them a request
 * needs a proof of work. A flood that does no work exhausts only the first lane.
 */
import { ADMISSION_WINDOW_SECONDS, ADMISSION_WINDOWS_ACCEPTED, admissionDigest, leadingZeroBits, type AdmissionWork } from '@saesame/types';
import { ApiError, now, type Env } from './env.ts';

export interface Lanes {
  /** Requests per minute that need no work. */
  free: number;
  /** Further requests per minute that are served with work. */
  paid: number;
  bits: number;
}

/** Adds one to a counter and returns its new value. */
export async function countIn(env: Env, key: string, seconds: number): Promise<number> {
  const window = Math.floor(now() / seconds);
  const row = await env.DB.prepare(
    `INSERT INTO rate_counters (bucket, count, expires_at) VALUES (?1, 1, ?2)
     ON CONFLICT (bucket) DO UPDATE SET count = count + 1 RETURNING count`
  )
    .bind(`${key}:${window}`, (window + 2) * seconds)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function admit(env: Env, scope: string, lanes: Lanes, work: AdmissionWork | undefined): Promise<void> {
  const window = Math.floor(now() / ADMISSION_WINDOW_SECONDS);
  const puzzle = { scope, window, bits: lanes.bits };
  if (!work) {
    if (lanes.free > 0 && (await countIn(env, `free:${scope}`, ADMISSION_WINDOW_SECONDS)) <= lanes.free) return;
    throw new ApiError('ADMISSION_REQUIRED', puzzle);
  }
  const fresh = work.window <= window && work.window > window - ADMISSION_WINDOWS_ACCEPTED;
  const digest = admissionDigest(scope, work.window, work.nonce);
  if (!fresh || leadingZeroBits(digest) < lanes.bits) throw new ApiError('ADMISSION_REQUIRED', puzzle);
  // Each solution once.
  const spent = await env.DB.prepare('INSERT INTO rate_counters (bucket, count, expires_at) VALUES (?1, 1, ?2) ON CONFLICT (bucket) DO NOTHING')
    .bind(`work:${btoa(String.fromCharCode(...digest))}`, (work.window + ADMISSION_WINDOWS_ACCEPTED + 1) * ADMISSION_WINDOW_SECONDS)
    .run();
  if (spent.meta.changes !== 1) throw new ApiError('ADMISSION_REQUIRED', puzzle);
  if ((await countIn(env, `paid:${scope}`, ADMISSION_WINDOW_SECONDS)) > lanes.paid) throw new ApiError('RATE_LIMITED');
}
