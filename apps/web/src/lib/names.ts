/**
 * Private names for members. The service knows an invitation only by a random id; whom it was for is
 * written down here, encrypted under a passphrase that stays in the browser. Same parameters as the
 * card backup: PBKDF2-SHA-256 to an AES-256-GCM key, WebCrypto only.
 *
 * A name is kept under the id of the invitation, and once the person has joined also under the number
 * of their card, so that it stays with them when they are invited again.
 */
export type Names = Record<string, string>;

export interface SealedNames {
  format: 'saesame.names';
  v: 1;
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt: string };
  iv: string;
  ciphertext: string;
}

export interface NamesKey {
  key: CryptoKey;
  salt: string;
}

const ITERATIONS = 600_000;
const ABOUT = new TextEncoder().encode('saesame.names.v1');
const SUBJECT = /^([0-9a-f]{32}|[1-9][0-9]{20,77})$/;
const MAX_NAME = 80;

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const failure = (message: string) => Object.assign(new Error(message), { code: 'NAMES_LOCKED' });

export async function namesKey(passphrase: string, salt = toBase64(crypto.getRandomValues(new Uint8Array(16)))): Promise<NamesKey> {
  if (passphrase.length < 8) throw new Error('Use a passphrase of at least 8 characters.');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(salt), iterations: ITERATIONS }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { key, salt };
}

/** Keeps what can be the name of an invitation or a card and drops everything else. */
export function tidy(value: unknown): Names {
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter((entry): entry is [string, string] => SUBJECT.test(entry[0]) && typeof entry[1] === 'string')
      .map(([id, name]) => [id, name.trim().slice(0, MAX_NAME)])
      .filter(([, name]) => name)
  );
}

export async function sealNames({ key, salt }: NamesKey, names: Names): Promise<SealedNames> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: ABOUT }, key, new TextEncoder().encode(JSON.stringify(tidy(names))));
  return { format: 'saesame.names', v: 1, kdf: { name: 'PBKDF2-SHA256', iterations: ITERATIONS, salt }, iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) };
}

/** Opens a list with the key it was sealed with. */
export async function openNames(sealed: SealedNames, { key }: NamesKey): Promise<Names> {
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(sealed.iv), additionalData: ABOUT }, key, fromBase64(sealed.ciphertext));
    return tidy(JSON.parse(new TextDecoder().decode(plain)));
  } catch {
    throw failure('Wrong passphrase, or the file was altered.');
  }
}

/** Reads a stored or exported list. Refuses files that are not one. */
export function parseNames(text: string): SealedNames {
  try {
    const value = JSON.parse(text) as SealedNames;
    if (value.format === 'saesame.names' && value.v === 1 && value.kdf.iterations === ITERATIONS && typeof value.kdf.salt === 'string') return value;
  } catch {
    // Said below.
  }
  throw failure('This is not a file of names from Saesame.');
}
