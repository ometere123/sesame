import { describe, expect, it } from 'vitest';
import { MAX_HOPS, nextWake } from '../../apps/api/src/wake.ts';

describe('waking the relayer', () => {
  it('comes back soon after progress, however long it had been waiting', () => {
    expect(nextWake('moved', 9)).toEqual({ delaySeconds: 3, hop: 0 });
    expect(nextWake('moved', MAX_HOPS)).toEqual({ delaySeconds: 3, hop: 0 });
  });

  it('backs off while nothing moves, and then stops', () => {
    const delays: number[] = [];
    for (let wake = nextWake('open', 0); wake; wake = nextWake('open', wake.hop)) delays.push(wake.delaySeconds);
    expect(delays).toHaveLength(MAX_HOPS);
    expect(delays.slice(0, 4)).toEqual([4, 5, 7, 11]);
    expect(Math.max(...delays)).toBe(60);
    expect(nextWake('busy', 0)).toEqual({ delaySeconds: 4, hop: 1 });
    expect(nextWake('idle', 0)).toBeNull();
  });
});
