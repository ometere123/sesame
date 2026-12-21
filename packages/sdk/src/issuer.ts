/** Issuer administration. Uses the same transport, so it needs no cross-origin access to the API. */
import type { PrivacyTransport } from '@saesame/nym-transport';
import type { createGateRequest, ErrorCode, RedemptionStatus } from '@saesame/types';
import type { z } from 'zod';
import type { Hex } from 'viem';
import { apiCaller } from './http.ts';

export interface IssuerGate {
  gate_id: Hex;
  name: string;
  created_at: number;
  active_members: number;
  revoked_members: number;
  anchored_epoch: number | null;
}
export interface IssuerEpoch {
  epoch: number;
  root: string;
  snapshot_hash: Hex;
  member_count: number;
  anchored_at: number | null;
  tx_hash: Hex | null;
}
export interface IssuerOperation {
  id: string;
  kind: 'create_gate' | 'register_action' | 'advance_root' | 'set_paused' | 'redeem';
  gate_id: Hex;
  status: RedemptionStatus;
  reason: ErrorCode | 'REVERTED' | null;
  tx_hash: Hex | null;
  spent_wei: string | null;
  attempts: number;
  created_at: number;
  updated_at: number;
}
export type NewGate = z.infer<typeof createGateRequest>;

export function createIssuerClient(config: { transport: PrivacyTransport; apiUrl: string; adminToken: string }) {
  const api = apiCaller(config.transport, config.apiUrl);
  const call = <T>(path: string, body?: unknown) => api.call<T>(`/v1/issuer${path}`, { body, token: config.adminToken });
  return {
    listGates: async () => (await call<{ gates: IssuerGate[] }>('/gates')).gates,
    createGate: (gate: NewGate) => call<{ gateId: Hex; policyHash: Hex; root: string; operations: string[] }>('/gates', gate),
    listEpochs: async (gateId: Hex) => (await call<{ epochs: IssuerEpoch[] }>(`/roots/${gateId}`)).epochs,
    listOperations: async () => (await call<{ operations: IssuerOperation[] }>('/operations')).operations,
    createInvites: async (gateId: Hex, count: number) => (await call<{ invites: string[] }>('/invites', { gateId, count })).invites,
    publish: (gateId: Hex) => call<{ epoch: number; root: string; operationId: string }>('/publish', { gateId }),
    revoke: (gateId: Hex, commitments: string[]) => call<{ epoch: number; root: string; operationId: string }>('/revocations', { gateId, commitments }),
    setPaused: (gateId: Hex, paused: boolean) => call<{ operationId: string }>('/pause', { gateId, paused })
  };
}

export type IssuerClient = ReturnType<typeof createIssuerClient>;
