/**
 * What the relay will carry. Everything here is public. The bearer token is known only to the
 * Saesame Worker; this file holds its SHA-256.
 */
import type { Address } from 'viem';
import relayers from './relayers.json' with { type: 'json' };
import tokenDigest from './token.sha256.json' with { type: 'json' };

export const RPC_URL = 'https://bsc-testnet-rpc.publicnode.com';
export const CHAIN_ID = 97;
/** The relayer keys' addresses. Transactions of any other sender are refused. */
export const RELAYERS = relayers as Address[];
export const CONTRACTS = {
  registry: '0x74055543c6feb299eec7a2c9e730eddf72d7eba8',
  actionGate: '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1',
  verifier: '0x00e1e9621b390e9c72262f83546c021af9eb525d'
} as const;
export const TOKEN_SHA256: string = tokenDigest.sha256;
