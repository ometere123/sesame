/**
 * Thin adapter over Semaphore 4.14.5. No custom cryptography: identities, the Lean IMT and the
 * Groth16 circuit all come from the pinned library. The holder secret never leaves this module's
 * caller; nothing here performs network I/O except snarkjs loading the artifact URLs it is given.
 */
import { Group } from '@semaphore-protocol/group';
import { Identity } from '@semaphore-protocol/identity';
import { generateProof } from '@semaphore-protocol/proof';
import { documentHash, fieldHash, snapshotSchema, MAX_SNAPSHOT_BYTES, TREE_DEPTH, type MembershipProof, type Snapshot } from '@saesame/types';
import type { Address, Hex } from 'viem';

export interface ProofArtifacts {
  wasm: string;
  zkey: string;
}

/** SHA-256 of the depth-10 artifacts from snark-artifacts.pse.dev/semaphore/4.13.0. */
export const ARTIFACT_SHA256 = {
  wasm: '1e9e1e3ad9917164bc96c751e32fae724400b92063f5a2cfd22ca64674bf4f96',
  zkey: 'f644af6753be9d48454d8f9bb74bf2e9a416dd7d1a704c3cf1d50e535969a19a'
} as const;

export type ProofErrorCode = 'SNAPSHOT_INVALID' | 'SNAPSHOT_DIGEST_MISMATCH' | 'STALE_ROOT' | 'REVOKED';

export class ProofError extends Error {
  readonly code: ProofErrorCode;
  constructor(code: ProofErrorCode, message: string) {
    super(message);
    this.name = 'ProofError';
    this.code = code;
  }
}

/** 32 random bytes from the platform CSPRNG. */
export function newHolderSecret(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

export function identityFromSecret(secret: Uint8Array): Identity {
  if (secret.byteLength !== 32) throw new Error('holder secret must be 32 bytes');
  return new Identity(secret);
}

/** The public commitment of a holder secret. */
export const commitmentOf = (secret: Uint8Array): bigint => identityFromSecret(secret).commitment;

export function buildGroup(members: readonly bigint[]): Group {
  return new Group([...members]);
}

export interface TrustedState {
  registry: Address;
  gateId: Hex;
  epoch: number;
  root: bigint;
  snapshotHash: Hex;
}

/**
 * Accepts a downloaded snapshot only if it is exactly the bytes anchored on chain and rebuilds
 * to the anchored root. `trusted` must come from the registry, not from the API.
 */
export function verifySnapshot(text: string, trusted: TrustedState): { snapshot: Snapshot; group: Group } {
  if (new TextEncoder().encode(text).byteLength > MAX_SNAPSHOT_BYTES) {
    throw new ProofError('SNAPSHOT_INVALID', 'Snapshot exceeds the size limit');
  }
  if (documentHash(text) !== trusted.snapshotHash) {
    throw new ProofError('SNAPSHOT_DIGEST_MISMATCH', 'Snapshot bytes do not match the hash anchored on BNB testnet');
  }
  let snapshot: Snapshot;
  try {
    snapshot = snapshotSchema.parse(JSON.parse(text));
  } catch {
    throw new ProofError('SNAPSHOT_INVALID', 'Snapshot format is not supported');
  }
  if (
    snapshot.registry.toLowerCase() !== trusted.registry.toLowerCase() ||
    snapshot.gateId !== trusted.gateId ||
    snapshot.epoch !== trusted.epoch
  ) {
    throw new ProofError('SNAPSHOT_INVALID', 'Snapshot belongs to a different gate or epoch');
  }
  const group = buildGroup(snapshot.members.map(BigInt));
  if (group.root !== trusted.root) throw new ProofError('STALE_ROOT', 'Snapshot does not rebuild to the anchored root');
  return { snapshot, group };
}

export async function proveMembership(input: {
  secret: Uint8Array;
  group: Group;
  scope: bigint;
  message: bigint;
  artifacts: ProofArtifacts;
}): Promise<MembershipProof> {
  const identity = identityFromSecret(input.secret);
  if (input.group.indexOf(identity.commitment) < 0) {
    throw new ProofError('REVOKED', 'This credential is not in the current group');
  }
  const proof = await generateProof(identity, input.group, input.message, input.scope, TREE_DEPTH, input.artifacts);
  return {
    merkleTreeDepth: TREE_DEPTH,
    merkleTreeRoot: proof.merkleTreeRoot,
    nullifier: proof.nullifier,
    message: proof.message,
    scope: proof.scope,
    points: proof.points as MembershipProof['points']
  };
}

/**
 * The public signals a verifier must use. Root, message and scope come from the verifier's own
 * state; only the nullifier is taken from the prover.
 */
export function publicSignals(root: bigint, nullifier: bigint, message: bigint, scope: bigint): readonly [bigint, bigint, bigint, bigint] {
  return [root, nullifier, fieldHash(message), fieldHash(scope)];
}

export function solidityPoints(points: MembershipProof['points']) {
  const p = points.map(BigInt) as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
  return {
    all: p,
    a: [p[0], p[1]] as const,
    b: [
      [p[2], p[3]],
      [p[4], p[5]]
    ] as const,
    c: [p[6], p[7]] as const
  };
}
