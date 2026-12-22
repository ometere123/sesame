/**
 * Portable encrypted backup of a holder secret, using WebCrypto only:
 * PBKDF2-SHA-256 to derive an AES-256-GCM key. The commitment is stored in clear so a holder can
 * tell backups apart; it is bound to the ciphertext as additional data.
 */
import { commitmentOf } from '@saesame/proofs';
import { SaesameError } from './errors.ts';

const ITERATIONS = 600_000;

/** An encrypted credential backup: a JSON file that is safe to store. */
export interface SealedCredential {
  /** Always saesame.credential. */
  format: 'saesame.credential';
  /** Format version. */
  v: 1;
  /** Public commitment, bound to the ciphertext as additional data. */
  commitment: string;
  /** PBKDF2 parameters. */
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt: string };
  /** AES-GCM nonce. */
  iv: string;
  /** The encrypted 32-byte secret. */
  ciphertext: string;
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);

async function keyFor(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', utf8(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Encrypts a holder secret with a passphrase of at least 8 characters. */
export async function sealCredential(secret: Uint8Array, passphrase: string): Promise<SealedCredential> {
  if (passphrase.length < 8) throw new SaesameError('BAD_PASSPHRASE', 'Use a passphrase of at least 8 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const commitment = commitmentOf(secret).toString();
  const key = await keyFor(passphrase, salt, ITERATIONS);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(commitment) }, key, secret as BufferSource);
  return {
    format: 'saesame.credential',
    v: 1,
    commitment,
    kdf: { name: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: toBase64(salt) },
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext))
  };
}

/** Decrypts a backup. Throws BAD_PASSPHRASE on a wrong passphrase or altered file. */
export async function openCredential(sealed: SealedCredential | string, passphrase: string): Promise<Uint8Array> {
  let value: SealedCredential;
  try {
    value = typeof sealed === 'string' ? (JSON.parse(sealed) as SealedCredential) : sealed;
    if (value.format !== 'saesame.credential' || value.v !== 1 || value.kdf.iterations < ITERATIONS || value.kdf.iterations > 5_000_000) {
      throw new Error('unsupported');
    }
  } catch (cause) {
    throw new SaesameError('BAD_PASSPHRASE', 'This is not a supported Saesame credential file.', { cause });
  }
  try {
    const key = await keyFor(passphrase, fromBase64(value.kdf.salt), value.kdf.iterations);
    const secret = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(value.iv) as BufferSource, additionalData: utf8(value.commitment) }, key, fromBase64(value.ciphertext) as BufferSource)
    );
    if (secret.byteLength !== 32 || commitmentOf(secret).toString() !== value.commitment) throw new Error('mismatch');
    return secret;
  } catch (cause) {
    throw new SaesameError('BAD_PASSPHRASE', 'Wrong passphrase, or the file was altered.', { cause });
  }
}
