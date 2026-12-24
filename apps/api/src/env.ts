import type { AdmissionPuzzle, ErrorCode } from '@saesame/types';

export interface Env {
  DB: D1Database;
  CONTENT: R2Bucket;
  JOBS: Queue<JobMessage>;

  BSC_TESTNET_RPC_URL: string;
  GATE_REGISTRY_ADDRESS: string;
  ACTION_GATE_ADDRESS: string;
  SEMAPHORE_VERIFIER_ADDRESS: string;
  /** "registry=0x…,actionGate=0x…,verifier=0x…": keccak256 of each deployed runtime bytecode. */
  CONTRACT_CODE_HASHES: string;
  APP_ALLOWED_ORIGINS: string;
  /** The reference library application. Practice publications are granted to it alone. */
  LIBRARY_ORIGIN?: string;
  RELAYER_MAX_GAS_BUDGET_WEI: string;
  /** How the relayer reaches the chain: 'mixnet' (only through the relay) or 'direct'. */
  RELAYER_RPC_ROUTE?: string;
  /** Comma-separated JSON-RPC addresses of the Nym relays, tried in turn. Required for 'mixnet'. */
  RELAY_URL?: string;
  /** 'megafuel' asks NodeReal's MegaFuel to pay for a transaction first. Only over the relays. Off if unset. */
  GAS_SPONSOR?: string;
  /** 'on' switches the Telegram door on, which also needs the bot's token. Off if unset. */
  TELEGRAM_DOOR?: string;
  /** 'on' lets organisers admit people by what a BNB wallet holds. Off if unset. */
  WALLET_JOINING?: string;
  SCHEDULER_DRIVER: string;

  // Secrets
  RELAYER_PRIVATE_KEY?: string;
  /** Further relayer keys, each sending on its own. Optional. */
  RELAYER_PRIVATE_KEY_2?: string;
  RELAYER_PRIVATE_KEY_3?: string;
  RELAYER_PRIVATE_KEY_4?: string;
  /** Bearer token every relay requires. */
  RELAY_TOKEN?: string;
  ISSUER_SIGNING_KEY?: string;
  /** Ed25519 private JWK. */
  CAPABILITY_SIGNING_PRIVATE_KEY?: string;
  /** Hex SHA-256 of the admin bearer token. The token itself is never stored here. */
  ADMIN_AUTH_SECRET?: string;
  /** Token of the Telegram bot. Without it there is no Telegram door and nothing else changes. */
  TELEGRAM_BOT_TOKEN?: string;
  /** Bearer token the external scheduler sends to /v1/internal/jobs. */
  SCHEDULER_AUTH_TOKEN?: string;
}

/** A queue message only says "look at the outbox". */
export interface JobMessage {
  /** How many wake-ups in a row have led nowhere. */
  hop?: number;
}

export class ApiError extends Error {
  constructor(readonly code: ErrorCode, readonly admission?: AdmissionPuzzle) {
    super(code);
  }
}

export const now = (): number => Math.floor(Date.now() / 1000);

export function randomHex(bytes: number): `0x${string}` {
  const value = crypto.getRandomValues(new Uint8Array(bytes));
  return `0x${[...value].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function randomToken(): string {
  const value = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export async function sha256Hex(value: string | ArrayBuffer): Promise<string> {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Both inputs are fixed-length hex digests. */
export function sameDigest(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
