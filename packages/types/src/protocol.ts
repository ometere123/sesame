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
// V2 adds the holder's own randomness. Redemption tags are fixed by the deployed contracts.
const LOGIN_SCOPE = tag('LOGIN_SCOPE_V2');
const LOGIN_MESSAGE = tag('LOGIN_MESSAGE_V2');
/**
 * Version of the login encoding, sent with every challenge request. Version 1 took all of the scope
 * from the server, so a server repeating a nonce could link one member's logins. It is refused.
 */
export const LOGIN_PROTOCOL = 2;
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

/**
 * The leaf that keeps a group with no members from having a root of zero, which the registry refuses.
 * It is a hash of the gate identifier, so anyone can recognise it, and nobody holds a secret for it.
 */
export const placeholderCommitment = (gateId: Hex): bigint => fieldHash(BigInt(tag(`saesame.placeholder:${gateId.toLowerCase()}`)));

export interface LoginContext {
  chainId: number;
  registry: Address;
  gateId: Hex;
  epoch: number;
  root: bigint;
  challengeId: Hex;
  nonce: Hex;
  /**
   * 256 random bits chosen by the holder's own client for this one proof, never by the server. It
   * makes the login scope, and so the nullifier, new every time.
   */
  holderNonce: Hex;
  audience: string;
  expiresAt: number;
}

/**
 * New for every proof, whatever the server sends, so login nullifiers cannot be used as a stable
 * identifier. The server's nonce gives it freshness; the holder's gives it unlinkability.
 */
export function loginScope(c: LoginContext): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }],
        [PROTOCOL, LOGIN_SCOPE, BigInt(c.chainId), c.registry, c.gateId, BigInt(c.epoch), c.nonce, c.holderNonce, audienceHash(c.audience)]
      )
    )
  );
}

export function loginMessage(c: LoginContext): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint64' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint64' }],
        [PROTOCOL, LOGIN_MESSAGE, BigInt(c.chainId), c.registry, c.gateId, BigInt(c.epoch), c.root, c.challengeId, c.holderNonce, audienceHash(c.audience), BigInt(c.expiresAt)]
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

/** Proofs a contract checks for itself (SaesameGated). Fixed by the Solidity encodings. */
const CONTRACT_SCOPE = tag('CONTRACT_SCOPE');
const CONTRACT_MESSAGE = tag('CONTRACT_MESSAGE');

export interface ContractActionContext {
  chainId: number;
  /** The contract that will check the proof. */
  contract: Address;
  gateId: Hex;
  /** Names the action. One member acts once per context. */
  context: Hex;
}

/** Stable for a member, contract, gate and context: the contract spends it once. */
export function contractScope(c: ContractActionContext): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }],
        [PROTOCOL, CONTRACT_SCOPE, BigInt(c.chainId), c.contract, c.gateId, c.context]
      )
    )
  );
}

export function contractMessage(c: ContractActionContext & { epoch: number; root: bigint; payload: Hex }): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint64' }, { type: 'uint256' }, { type: 'bytes32' }],
        [PROTOCOL, CONTRACT_MESSAGE, BigInt(c.chainId), c.contract, c.gateId, c.context, BigInt(c.epoch), c.root, c.payload]
      )
    )
  );
}

/** Proofs that open a Telegram group. Separate from logins, claims and contracts. */
const DOOR_SCOPE = tag('DOOR_SCOPE');
const DOOR_MESSAGE = tag('DOOR_MESSAGE');

/** A UTC month as a number, for example 202612. */
export function monthOf(seconds: number): number {
  const date = new Date(seconds * 1000);
  return date.getUTCFullYear() * 100 + date.getUTCMonth() + 1;
}

export interface DoorContext {
  chainId: number;
  registry: Address;
  gateId: Hex;
  doorId: Hex;
  /** UTC month, see monthOf. */
  month: number;
}

/** Stable for a member, door and month, so one card lets in one account a month. */
export function doorScope(c: DoorContext): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint32' }],
        [PROTOCOL, DOOR_SCOPE, BigInt(c.chainId), c.registry, c.gateId, c.doorId, c.month]
      )
    )
  );
}

/** Binds the proof to the current group and to one pass, of which the service gets the hash only. */
export function doorMessage(c: DoorContext & { epoch: number; root: bigint; passHash: Hex }): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint32' }, { type: 'uint64' }, { type: 'uint256' }, { type: 'bytes32' }],
        [PROTOCOL, DOOR_MESSAGE, BigInt(c.chainId), c.registry, c.gateId, c.doorId, c.month, BigInt(c.epoch), c.root, c.passHash]
      )
    )
  );
}
