/**
 * Canonical encodings. The Solidity side (ActionGate) computes the redemption values
 * itself; the integration tests assert both sides agree byte for byte.
 */
import { encodeAbiParameters, keccak256, toBytes, type Address, type Hex } from 'viem';

/** BNB Smart Chain testnet. */
export const CHAIN_ID = 97;
/** Fixed circuit depth, so a proof does not reveal group size by depth. */
export const TREE_DEPTH = 10;
/** Largest group a gate can hold. */
export const MAX_MEMBERS = 2 ** TREE_DEPTH;
export const MAX_SNAPSHOT_BYTES = 128 * 1024;
export const CHALLENGE_TTL_SECONDS = 180;
export const CAPABILITY_TTL_SECONDS = 300;

const tag = (value: string): Hex => keccak256(toBytes(value));
export const PROTOCOL = tag('SAESAME_V1');
const LOGIN_SCOPE = tag('LOGIN_SCOPE');
const LOGIN_MESSAGE = tag('LOGIN_MESSAGE');
const REDEEM_SCOPE = tag('REDEEM_SCOPE');
const REDEEM_MESSAGE = tag('REDEEM_MESSAGE');

/** Identifier of an action, derived from its name. */
export const actionIdFor = (name: string): Hex => tag(`saesame.action:${name}`);
export const gateSaltFor = (name: string): Hex => tag(`saesame.gate:${name}`);
export const gateIdFor = (issuer: Address, salt: Hex): Hex =>
  keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [issuer, salt]));
export const audienceHash = (origin: string): Hex => tag(origin);

/** Semaphore's mapping of an arbitrary uint256 into the circuit field. */
export const fieldHash = (value: bigint): bigint =>
  BigInt(keccak256(encodeAbiParameters([{ type: 'uint256' }], [value]))) >> 8n;

export interface LoginContext {
  chainId: number;
  registry: Address;
  gateId: Hex;
  epoch: number;
  root: bigint;
  challengeId: Hex;
  nonce: Hex;
  audience: string;
  expiresAt: number;
}

/** Fresh per challenge, so login nullifiers cannot be used as a stable identifier. */
export function loginScope(c: LoginContext): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'bytes32' }],
        [PROTOCOL, LOGIN_SCOPE, BigInt(c.chainId), c.registry, c.gateId, BigInt(c.epoch), c.nonce, audienceHash(c.audience)]
      )
    )
  );
}

export function loginMessage(c: LoginContext): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint64' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint64' }],
        [PROTOCOL, LOGIN_MESSAGE, BigInt(c.chainId), c.registry, c.gateId, BigInt(c.epoch), c.root, c.challengeId, audienceHash(c.audience), BigInt(c.expiresAt)]
      )
    )
  );
}

export interface RedeemContext {
  chainId: number;
  actionGate: Address;
  gateId: Hex;
  actionId: Hex;
  epoch: number;
  root: bigint;
  ticketCommitment: Hex;
  deadline: number;
}

/** Stable for an action: no epoch, root, deadline or relayer. */
export function redeemScope(c: Pick<RedeemContext, 'chainId' | 'actionGate' | 'gateId' | 'actionId'>): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }],
        [PROTOCOL, REDEEM_SCOPE, BigInt(c.chainId), c.actionGate, c.gateId, c.actionId]
      )
    )
  );
}

export function redeemMessage(c: RedeemContext): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint64' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'uint64' }],
        [PROTOCOL, REDEEM_MESSAGE, BigInt(c.chainId), c.actionGate, c.gateId, c.actionId, BigInt(c.epoch), c.root, c.ticketCommitment, BigInt(c.deadline)]
      )
    )
  );
}
