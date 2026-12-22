/**
 * What this tab keeps across a reload, which is how a lost Nym tunnel is rebuilt: a practice
 * membership, its reservation and a reviewer pass not yet used. It is encrypted with an AES key
 * that the browser holds and will not export, so no secret sits in storage as text. This does not
 * protect against script running inside this page.
 */
const DATABASE = 'field-library';
const PREFIX = 'field-library.v2.';
const memory = new Map<string, unknown>();

function request<T>(source: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    source.onsuccess = () => resolve(source.result);
    source.onerror = () => reject(source.error ?? new Error('storage failed'));
  });
}

let held: Promise<CryptoKey | null> | undefined;
function deviceKey(): Promise<CryptoKey | null> {
  held ??= (async () => {
    try {
      const open = indexedDB.open(DATABASE, 1);
      open.onupgradeneeded = () => void open.result.createObjectStore('keys');
      const database = await request(open);
      const found = (await request(database.transaction('keys').objectStore('keys').get('session'))) as CryptoKey | undefined;
      if (found) return found;
      const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      // `add` keeps the first key if two tabs arrive together.
      await request(database.transaction('keys', 'readwrite').objectStore('keys').add(made, 'session')).catch(() => undefined);
      return ((await request(database.transaction('keys').objectStore('keys').get('session'))) as CryptoKey) ?? made;
    } catch {
      return null; // No storage (some private windows): keep things in memory only.
    }
  })();
  return held;
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export async function keep(name: string, value: unknown): Promise<void> {
  memory.set(name, value);
  const key = await deviceKey();
  if (!key) return;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(name) }, key, new TextEncoder().encode(JSON.stringify(value)));
  window.sessionStorage.setItem(PREFIX + name, JSON.stringify({ iv: toBase64(iv), data: toBase64(new Uint8Array(data)) }));
}

export async function recall<T>(name: string): Promise<T | null> {
  if (memory.has(name)) return memory.get(name) as T;
  const stored = window.sessionStorage.getItem(PREFIX + name);
  const key = stored ? await deviceKey() : null;
  if (!stored || !key) return null;
  try {
    const { iv, data } = JSON.parse(stored) as { iv: string; data: string };
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv), additionalData: new TextEncoder().encode(name) }, key, fromBase64(data));
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    window.sessionStorage.removeItem(PREFIX + name);
    return null;
  }
}

export function drop(name: string): void {
  memory.delete(name);
  window.sessionStorage.removeItem(PREFIX + name);
}

/**
 * The copy a member chooses to keep on this device, so that it survives closing the browser. It is
 * the same passphrase-encrypted file the download gives: without the passphrase it opens nothing.
 */
const DEVICE = 'field-library.card.v1';

export function deviceCard(): string | null {
  try {
    return window.localStorage.getItem(DEVICE);
  } catch {
    return null;
  }
}

/** Throws where the browser refuses storage, so the member is not told it was kept. */
export function keepOnDevice(file: string): void {
  window.localStorage.setItem(DEVICE, file);
}

export function removeFromDevice(): void {
  try {
    window.localStorage.removeItem(DEVICE);
  } catch {
    // Nothing was kept.
  }
}
