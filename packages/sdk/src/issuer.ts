/** Issuer administration. Uses the same transport, so it needs no cross-origin access to the API. */
import type { PrivacyTransport } from '@saesame/nym-transport';
import type { createGateRequest, ErrorCode, Policy, RedemptionStatus } from '@saesame/types';
import type { z } from 'zod';
import type { Hex } from 'viem';
import { apiCaller } from './http.ts';

/** A gate as the issuer sees it. */
export interface IssuerGate {
  /** Gate identifier. */
  gate_id: Hex;
  /** Name the identifier was derived from. */
  name: string;
  /** Unix time in seconds. */
  created_at: number;
  /** Members in the current group. */
  active_members: number;
  /** Members replaced by zero leaves. */
  revoked_members: number;
  /** Latest epoch final on chain, or null. */
  anchored_epoch: number | null;
}
/** One entry of a gate’s root history. */
export interface IssuerEpoch {
  /** Epoch number. */
  epoch: number;
  /** Membership root. */
  root: string;
  /** Hash of the snapshot document. */
  snapshot_hash: Hex;
  /** Leaves, including revoked ones. */
  member_count: number;
  /** When the root became final, or null. */
  anchored_at: number | null;
  /** Anchoring transaction. */
  tx_hash: Hex | null;
}
/** One entry of the transaction outbox. */
export interface IssuerOperation {
  /** Operation identifier. */
  id: string;
  /** Which contract call it makes. */
  kind: 'create_gate' | 'register_action' | 'advance_root' | 'set_paused' | 'redeem';
  /** Gate it acts on. */
  gate_id: Hex;
  /** queued, submitted, reconciling, confirmed or rejected. */
  status: RedemptionStatus;
  /** Why it was rejected. */
  reason: ErrorCode | 'REVERTED' | null;
  /** Transaction, once signed. */
  tx_hash: Hex | null;
  /** Gas paid by the relayer. */
  spent_wei: string | null;
  /** Signed transactions so far. */
  attempts: number;
  /** Unix time in seconds. */
  created_at: number;
  /** Unix time of the last change. */
  updated_at: number;
}
/** One gate with its chain state, content, history and transactions. */
export interface IssuerGateDetail {
  /** Gate identifier. */
  gateId: Hex;
  /** Name the identifier was derived from. */
  name: string;
  /** Unix time in seconds. */
  createdAt: number;
  /** Address whose signature the registry accepts. */
  issuer: Hex;
  /** The published policy. */
  policy: Policy;
  /** Hash of the policy anchored on chain. */
  policyHash: Hex;
  /** Finalized chain state, or null before the gate is created. */
  chain: { epoch: number; root: string; paused: boolean } | null;
  /** Counts only. */
  members: { active: number; revoked: number; limit: number; pendingInvites: number };
  /** Stored membership differs from the chain and no update is on its way: publish again. */
  unpublished: boolean;
  /** A membership update is waiting for the chain. */
  pending: boolean;
  /** One-use actions, with redemptions counted by the contract. */
  actions: Array<{ id: Hex; title: string; deadline: number | null; capacity: number | null; redeemed: number }>;
  /** Protected documents and the hash of their current text. */
  resources: Array<{ id: string; title: string; audiences: string[]; sha256: string | null }>;
  /** Newest first. */
  epochs: IssuerEpoch[];
  /** Newest first. */
  operations: IssuerOperation[];
  /** Gas the relayer has paid for this gate. */
  gasSpentWei: string;
}
/** What pays for the chain, for the operator to look after. */
export interface RelayerFunds {
  /** One entry per relayer key. `low` means it should be topped up. */
  relayers: Array<{ address: Hex; balanceWei: string; low: boolean; inFlight: number }>;
  /** The gas budget all keys share. */
  budget: { totalWei: string; spentWei: string; reservedWei: string; remainingWei: string; low: boolean };
  /** Roughly how many more claims the balances and the budget pay for. */
  claimsLeft: number;
  /** How the relayer reaches the chain. */
  route: 'mixnet' | 'direct';
  /** The Nym relays. `unlisted` names relayer keys a relay would refuse. */
  relays: Array<{ host: string; ok: boolean; unlisted: Hex[] }>;
}
/** Request body for creating a gate. See the CreateGateRequest schema. */
export type NewGate = z.infer<typeof createGateRequest>;

/** Creates an issuer client. It uses the same transport, so the service needs no cross-origin access. */
export function createIssuerClient(config: { transport: PrivacyTransport; apiUrl: string; adminToken: string }) {
  const api = apiCaller(config.transport, config.apiUrl);
  const call = <T>(path: string, body?: unknown) => api.call<T>(`/v1/issuer${path}`, { body, token: config.adminToken });
  return {
    /** Gates with member counts. */
    listGates: async () => (await call<{ gates: IssuerGate[] }>('/gates')).gates,
    /** Creates a gate and queues its registration on chain. */
    createGate: (gate: NewGate) => call<{ gateId: Hex; policyHash: Hex; root: string; operations: string[] }>('/gates', gate),
    /** One gate in full. */
    getGate: (gateId: Hex) => call<IssuerGateDetail>(`/gates/${gateId}`),
    /** Replaces the text of a protected document. */
    updateResource: (gateId: Hex, resourceId: string, body: string) => call<{ sha256: string }>(`/gates/${gateId}/resources/${resourceId}`, { body }),
    /** Root history of a gate. */
    listEpochs: async (gateId: Hex) => (await call<{ epochs: IssuerEpoch[] }>(`/roots/${gateId}`)).epochs,
    /** The 50 most recent chain operations. */
    listOperations: async () => (await call<{ operations: IssuerOperation[] }>('/operations')).operations,
    /** Relayer balances, the shared gas budget and the state of the relays. */
    getRelayers: () => call<RelayerFunds>('/relayers'),
    /** Single-use invitations, valid for 24 hours. */
    createInvites: async (gateId: Hex, count: number) => (await call<{ invites: string[] }>('/invites', { gateId, count })).invites,
    /** Publishes members enrolled since the last epoch. */
    publish: (gateId: Hex) => call<{ epoch: number; root: string; operationId: string }>('/publish', { gateId }),
    /** Removes members by commitment and publishes the next epoch. */
    revoke: (gateId: Hex, commitments: string[]) => call<{ epoch: number; root: string; operationId: string }>('/revocations', { gateId, commitments }),
    /** Pauses or resumes a gate on chain. */
    setPaused: (gateId: Hex, paused: boolean) => call<{ operationId: string }>('/pause', { gateId, paused })
  };
}

/** The client returned by createIssuerClient. */
export type IssuerClient = ReturnType<typeof createIssuerClient>;
