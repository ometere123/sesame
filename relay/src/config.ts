/**
 * What the relay will carry. Everything here is public. The bearer token is known only to the
 * Saesame Worker; this file holds its SHA-256.
 */
import type { Address } from 'viem';
import relayers from './relayers.json' with { type: 'json' };
import tokenDigest from './token.sha256.json' with { type: 'json' };

export const RPC_URL = 'https://bsc-testnet-rpc.publicnode.com';
/**
 * MegaFuel, which can pay the gas of a transaction signed with a gas price of zero. It is asked only
 * about, and given only, the listed relayers' transactions, through the same tunnel.
 */
export const SPONSOR_URL = 'https://bsc-megafuel-testnet.nodereal.io';
export const CHAIN_ID = 97;
/** The relayer keys' addresses. Transactions of any other sender are refused. A copy that serves another deployment names its own. */
export const RELAYERS = (process.env.RELAYERS ? process.env.RELAYERS.split(',').map((a) => a.trim()) : relayers) as Address[];
export const CONTRACTS = {
  registry: '0x74055543c6feb299eec7a2c9e730eddf72d7eba8',
  actionGate: '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1',
  verifier: '0x00e1e9621b390e9c72262f83546c021af9eb525d'
} as const;
export const TOKEN_SHA256: string = process.env.RELAY_TOKEN_SHA256 ?? tokenDigest.sha256;
if (RELAYERS.some((a) => !/^0x[0-9a-fA-F]{40}$/.test(a)) || !/^[0-9a-f]{64}$/.test(TOKEN_SHA256)) throw new Error('RELAYERS or RELAY_TOKEN_SHA256 is not valid');
