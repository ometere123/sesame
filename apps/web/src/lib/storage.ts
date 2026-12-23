/**
 * What this browser keeps between visits: the passphrase-encrypted credential, and receipts for
 * redemptions, which hold ticket secrets and are encrypted under the credential that made them.
 * Nothing here is ever sent to a server.
 */
import type { Claim, ClaimStage, RedemptionStatus, SealedCredential, SealedRecord } from '@saesame/sdk';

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
}

const CREDENTIAL = 'saesame.credential.v1';
/** Receipts written in plain text by earlier releases. Sealed and removed at the next unlock. */
const LEGACY_CLAIMS = 'saesame.claims.v1';
const RECEIPTS = 'saesame.receipts.v2';
const GATES = 'saesame.gates.v1';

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
export const eraseAll = () => [CREDENTIAL, LEGACY_CLAIMS, RECEIPTS, GATES].forEach((key) => window.localStorage.removeItem(key));
