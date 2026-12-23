import { describe, expect, it } from 'vitest';
import { arrivedByReload, askNextPage, AUTOMATIC_RELOADS, takeAutomaticReload } from './recovery';

function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    key: () => null,
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => void values.set(k, v),
    removeItem: (k) => void values.delete(k)
  };
}

describe('automatic reloads', () => {
  it('stops after two, however many pages fail', () => {
    const store = storage();
    let used = arrivedByReload(store)?.used ?? 0;
    let reloads = 0;
    while (takeAutomaticReload(store, used) !== null) {
      reloads += 1;
      used = arrivedByReload(store)!.used;
      if (reloads > 10) throw new Error('loop');
    }
    expect(reloads).toBe(AUTOMATIC_RELOADS);
    expect(arrivedByReload(store)).toBeNull();
  });

  it('starts counting again when the person asks for a reload', () => {
    const store = storage();
    askNextPage(store, 0);
    expect(arrivedByReload(store)).toEqual({ used: 0 });
  });

  it('never reloads by itself when the count cannot be kept', () => {
    const full = { ...storage(), setItem: () => { throw new Error('quota'); } };
    const silent = { ...storage(), setItem: () => {}, getItem: () => null };
    expect(takeAutomaticReload(full, 0)).toBeNull();
    expect(takeAutomaticReload(silent, 0)).toBeNull();
  });

  it('treats a damaged count as spent', () => {
    const store = storage();
    store.setItem('saesame.reconnect', 'NaN');
    expect(arrivedByReload(store)).toEqual({ used: AUTOMATIC_RELOADS });
  });
});
