/** When the queue should next wake the relayer. Kept apart from the Worker so it can be tested. */

/** 'moved' means this pass sent or finished something; 'open' and 'busy' mean it did not. */
export type PumpState = 'idle' | 'moved' | 'open' | 'busy';

export const MAX_HOPS = 12;

/**
 * Soon after progress, because the next step is usually ready; further apart while nothing moves,
 * and then left to the scheduled reconcile job. Null when there is no reason to wake again.
 */
export function nextWake(state: PumpState, hop: number): { delaySeconds: number; hop: number } | null {
  if (state === 'idle') return null;
  if (state === 'moved') return { delaySeconds: 3, hop: 0 };
  return hop < MAX_HOPS ? { delaySeconds: Math.min(60, 3 + 2 ** hop), hop: hop + 1 } : null;
}
