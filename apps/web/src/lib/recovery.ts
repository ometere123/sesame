/**
 * One page can build one Nym tunnel, and only a new page gets another gateway. So when a tunnel
 * cannot be built the page reloads itself and tries again, at most twice, and then asks. The count
 * travels in this tab's session storage; nothing is ever retried by another route.
 */
export const AUTOMATIC_RELOADS = 2;
const KEY = 'saesame.reconnect';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Reads and clears the note left by the page before this one. Null if this page was simply opened. */
export function arrivedByReload(store: Store): { used: number } | null {
  const value = store.getItem(KEY);
  if (value === null) return null;
  store.removeItem(KEY);
  const used = Number(value);
  // An unreadable count is treated as spent, so that it can never start a loop.
  return { used: Number.isInteger(used) && used >= 0 && used <= AUTOMATIC_RELOADS ? used : AUTOMATIC_RELOADS };
}

/** Asks the next page to connect by itself. False if it could not be noted down. */
export function askNextPage(store: Store, used: number): boolean {
  try {
    store.setItem(KEY, String(used));
    return store.getItem(KEY) === String(used);
  } catch {
    return false;
  }
}

/** Takes one automatic reload. Null when they are spent or could not be counted. */
export function takeAutomaticReload(store: Store, used: number): number | null {
  if (used >= AUTOMATIC_RELOADS) return null;
  return askNextPage(store, used + 1) ? used + 1 : null;
}
