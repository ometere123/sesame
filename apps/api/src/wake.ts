/** When the queue should next wake the relayer. Kept apart from the Worker so it can be tested. */

/**
 * How a run of the relayer ended: something more to send at once, work left after getting somewhere,
 * work left after getting nowhere, every lane held by another worker, or nothing left.
 */
export type PumpState = 'idle' | 'more' | 'moved' | 'open' | 'busy';

export const MAX_HOPS = 12;

/**
 * Soon after progress, because the next step is usually ready; further apart while nothing moves,
 * and then left to the scheduled reconcile job. Null when there is no reason to wake again.
 */
export function nextWake(state: PumpState, hop: number): { delaySeconds: number; hop: number } | null {
  if (state === 'idle') return null;
  if (state === 'more') return { delaySeconds: 0, hop: 0 };
  if (state === 'moved') return { delaySeconds: 1, hop: 0 };
  return hop < MAX_HOPS ? { delaySeconds: Math.min(60, state === 'busy' ? 5 : 2 ** hop), hop: hop + 1 } : null;
}
