/** Canonical byte representations whose hashes are anchored on chain. */
import { keccak256, toBytes, type Address, type Hex } from 'viem';
import { z } from 'zod';
import { CHAIN_ID, MAX_MEMBERS, MAX_SNAPSHOT_BYTES, TREE_DEPTH } from './protocol.ts';
import { address, bytes32, fieldElement } from './primitives.ts';
import { choices } from './vote.ts';

export const snapshotSchema = z.strictObject({
  v: z.literal(1),
  chainId: z.literal(CHAIN_ID),
  registry: address,
  gateId: bytes32,
  epoch: z.number().int().positive(),
  treeDepth: z.literal(TREE_DEPTH),
  tree: z.literal('semaphore-v4-leanimt'),
  /** Insertion order. A revoked member stays as "0" so other positions do not move. */
  members: z.array(fieldElement).min(1).max(MAX_MEMBERS)
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export function encodeSnapshot(input: { registry: Address; gateId: Hex; epoch: number; members: readonly bigint[] }): string {
  const snapshot: Snapshot = {
    v: 1,
    chainId: CHAIN_ID,
    registry: input.registry,
    gateId: input.gateId,
    epoch: input.epoch,
    treeDepth: TREE_DEPTH,
    tree: 'semaphore-v4-leanimt',
    members: input.members.map(String)
  };
  const text = JSON.stringify(snapshotSchema.parse(snapshot));
  if (new TextEncoder().encode(text).byteLength > MAX_SNAPSHOT_BYTES) throw new Error('snapshot exceeds size limit');
  return text;
}

export const policySchema = z.strictObject({
  v: z.literal(1),
  gateId: bytes32,
  name: z.string().min(1).max(80),
  /** App origins that may request access. Login proofs are bound to one of them. */
  audiences: z.array(z.url()).min(1).max(8),
  /** resourceId to the audiences allowed to read it. */
  resources: z.array(z.strictObject({ id: z.string().regex(/^[a-z0-9-]{1,64}$/), title: z.string().max(120), audiences: z.array(z.url()).min(1) })).max(16),
  /** With `choices`, claiming is voting: the ticket seals one of them. */
  actions: z.array(z.strictObject({ id: bytes32, title: z.string().max(120), choices: choices.optional() })).max(8),
  /** Who decides eligibility, shown to holders before they enrol. */
  issuerStatement: z.string().max(400)
});
/** The gate policy. Its canonical bytes are hashed on chain. */
export type Policy = z.infer<typeof policySchema>;

export const encodePolicy = (policy: Policy): string => JSON.stringify(policySchema.parse(policy));
/** keccak256 of a canonical document, as anchored on chain. */
export const documentHash = (text: string): Hex => keccak256(toBytes(text));
