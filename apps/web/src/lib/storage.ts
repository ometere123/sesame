/**
 * What this browser keeps between visits: the passphrase-encrypted credential, and receipts for
 * redemptions (needed to check their status). Nothing here is ever sent to a server.
 */
import type { Claim, RedemptionStatus, SealedCredential } from '@saesame/sdk';

export interface StoredClaim {
  claim: Claim;
  gateName: string;
  actionTitle: string;
  createdAt: number;
  status?: RedemptionStatus;
  txHash?: string;
  reason?: string;
  onChain?: boolean;
}

const CREDENTIAL = 'saesame.credential.v1';
const CLAIMS = 'saesame.claims.v1';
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
export const readClaims = () => read<StoredClaim[]>(CLAIMS, []);
export const writeClaims = (value: StoredClaim[]) => write(CLAIMS, value.length ? value.slice(0, 50) : null);
export const readRecentGates = () => read<string[]>(GATES, []);
export const rememberGate = (gateId: string) => write(GATES, [gateId, ...readRecentGates().filter((g) => g !== gateId)].slice(0, 6));
export const eraseAll = () => [CREDENTIAL, CLAIMS, GATES].forEach((key) => window.localStorage.removeItem(key));
