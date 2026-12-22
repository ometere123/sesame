/**
 * Admission by proof of work, for requests that cost the service something and arrive from people it
 * deliberately cannot tell apart. No identity, address or cookie is involved: a client spends a
 * moment of CPU, bound to one purpose and one minute, and the service accepts each solution once.
 * It raises the price of a flood; it does not stop a determined attacker.
 */
import { sha256, toBytes } from 'viem';
import { z } from 'zod';

export const ADMISSION_WINDOW_SECONDS = 60;
/** How many earlier minutes a solution stays usable, allowing for a slow mixnet. */
export const ADMISSION_WINDOWS_ACCEPTED = 3;
/** The most work a client will do, so a hostile service cannot keep it busy. */
export const ADMISSION_MAX_BITS = 22;

export const admissionWork = z.strictObject({ window: z.number().int().nonnegative(), nonce: z.string().regex(/^[0-9a-f]{1,48}$/) });
export type AdmissionWork = z.infer<typeof admissionWork>;

/** What the service asks for when it refuses a request for want of work. */
export interface AdmissionPuzzle {
  scope: string;
  window: number;
  bits: number;
}

export const admissionDigest = (scope: string, window: number, nonce: string): Uint8Array =>
  sha256(toBytes(`saesame-admission:v1|${scope}|${window}|${nonce}`), 'bytes');

export function leadingZeroBits(bytes: Uint8Array): number {
  let bits = 0;
  for (const byte of bytes) {
    if (byte !== 0) return bits + Math.clz32(byte) - 24;
    bits += 8;
  }
  return bits;
}

/** Finds a nonce, yielding to the event loop so a page stays responsive. */
export async function solveAdmission(puzzle: AdmissionPuzzle): Promise<AdmissionWork> {
  if (!Number.isInteger(puzzle.bits) || puzzle.bits < 1 || puzzle.bits > ADMISSION_MAX_BITS) throw new Error('unsupported admission difficulty');
  const prefix = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  for (let attempt = 0; ; attempt++) {
    const nonce = `${prefix}${attempt.toString(16)}`;
    if (leadingZeroBits(admissionDigest(puzzle.scope, puzzle.window, nonce)) >= puzzle.bits) return { window: puzzle.window, nonce };
    if (attempt % 5_000 === 4_999) await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
