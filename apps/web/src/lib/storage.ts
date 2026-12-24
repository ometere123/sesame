/**
 * What this browser keeps between visits: the passphrase-encrypted credential; receipts for
 * redemptions, which hold ticket secrets, and the groups it joined, both encrypted under the
 * credential; and an organiser's private names, encrypted under a passphrase of their own.
 * Nothing here is ever sent to a server.
 */
import type { Claim, ClaimStage, RedemptionStatus, SealedCredential, SealedRecord } from '@saesame/sdk';
import type { SealedNames } from './names';

export interface StoredClaim {
  claim: Claim;
  gateName: string;
  actionTitle: string;
  createdAt: number;
  status?: RedemptionStatus;
  stage?: ClaimStage;
  txHash?: string;
  reason?: string;
  onChain?: boolean;
  /** For a vote: the option as it was worded. */
  choice?: string;
}

/** A group this card was put forward for. Whether it is in is always asked of the chain. */
export interface JoinedGroup {
  gateId: `0x${string}`;
  name: string;
  joinedAt: number;
  memberUntil: number | null;
  /** It has been in the group since it last joined, so being absent now means it was removed. */
  wasIn?: boolean;
}

const CREDENTIAL = 'saesame.credential.v1';
/** Receipts written in plain text by earlier releases. Sealed and removed at the next unlock. */
const LEGACY_CLAIMS = 'saesame.claims.v1';
const RECEIPTS = 'saesame.receipts.v2';
const GATES = 'saesame.gates.v1';
const JOINED = 'saesame.joined.v1';
/** Public number of the card whose backup was downloaded here, or that came from one. */
const BACKED_UP = 'saesame.backup.v1';
const NAMES = 'saesame.names.v1';
const KEYS = [CREDENTIAL, LEGACY_CLAIMS, RECEIPTS, GATES, JOINED, BACKED_UP, NAMES, 'saesame.demo.claim'];

function read<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown): void {
  if (value === null) window.localStorage.removeItem(key);
  else window.localStorage.setItem(key, JSON.stringify(value));
}

export const readSealed = () => read<SealedCredential | null>(CREDENTIAL, null);
export const writeSealed = (value: SealedCredential | null) => write(CREDENTIAL, value);
export const readSealedReceipts = () => read<SealedRecord[]>(RECEIPTS, []);
export const writeSealedReceipts = (value: SealedRecord[]) => write(RECEIPTS, value.length ? value.slice(0, 100) : null);
export const readLegacyClaims = () => read<StoredClaim[]>(LEGACY_CLAIMS, []);
export const dropLegacyClaims = () => write(LEGACY_CLAIMS, null);
export const readRecentGates = () => read<string[]>(GATES, []);
export const rememberGate = (gateId: string) => write(GATES, [gateId, ...readRecentGates().filter((g) => g !== gateId)].slice(0, 6));
export const readJoined = () => read<SealedRecord[]>(JOINED, []);
export const writeJoined = (value: SealedRecord[]) => write(JOINED, value.length ? value.slice(0, 50) : null);
export const readBackedUp = () => read<string | null>(BACKED_UP, null);
export const writeBackedUp = (commitment: string | null) => write(BACKED_UP, commitment);
/** One list per access key holder, so two people who share a browser do not share names. */
export const readNames = (account: string) => read<Record<string, SealedNames>>(NAMES, {})[account] ?? null;
export const writeNames = (account: string, value: SealedNames) => write(NAMES, { ...read<Record<string, SealedNames>>(NAMES, {}), [account]: value });
export const eraseAll = () => KEYS.forEach((key) => window.localStorage.removeItem(key));
