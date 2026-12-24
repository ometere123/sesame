/**
 * One page can build one Nym tunnel, so another gateway means another page. When a tunnel cannot be
 * built the page reloads itself and tries again, at most twice, then asks. The count travels in this
 * tab's session storage, and nothing is ever retried by another route.
 */
export const AUTOMATIC_RELOADS = 2;
const KEY = 'field-library.reconnect';

interface Note {
  used: number;
  /** The visitor was getting a card, so the next page carries on with it. */
  joining: boolean;
}

let used = 0;

function leave(note: Note): boolean {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(note));
    return window.sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

/** What the page before this one asked for. Read once. */
export function arrival(): Note | null {
  const text = window.sessionStorage.getItem(KEY);
  if (text === null) return null;
  window.sessionStorage.removeItem(KEY);
  try {
    const note = JSON.parse(text) as Note;
    used = Number.isInteger(note.used) && note.used >= 0 ? note.used : AUTOMATIC_RELOADS;
    return { used, joining: note.joining === true };
  } catch {
    used = AUTOMATIC_RELOADS;
    return null;
  }
}

/** Takes one automatic reload and says which it is, or null when they are spent. */
export function reloadForAnotherGateway(joining: boolean): number | null {
  if (used >= AUTOMATIC_RELOADS || !leave({ used: used + 1, joining })) return null;
  setTimeout(() => location.reload(), 2500);
  return used + 1;
}

/** The visitor asked for a reload, so the automatic ones are available again. */
export function reloadNow(): void {
  leave({ used: 0, joining: false });
  location.reload();
}
