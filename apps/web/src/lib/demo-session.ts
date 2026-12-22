'use client';
/** The three demo endpoints, reached through the same strict transport as every protected flow. */
import type { PrivacyTransport } from '@saesame/sdk';
import { DEPLOYMENT } from './deployment';

export interface DemoSession {
  sessionId: string;
  gateId: `0x${string}`;
  actionId: `0x${string}`;
  expiresAt: number;
}
export interface DemoOperation {
  kind: 'create_gate' | 'register_action' | 'advance_root' | 'redeem' | 'set_paused';
  status: string;
  txHash?: `0x${string}`;
  reason?: string;
}
export interface DemoStatus extends DemoSession {
  stage: 'creating' | 'ready' | 'revoking' | 'revoked' | 'failed';
  operations: DemoOperation[];
}

/** Repeats a request with proof of work when the service is busy or asks for it. */
async function call<T>(transport: PrivacyTransport, path: string, init: { token?: string; body?: unknown } = {}): Promise<T> {
  const { withAdmission } = await import('@saesame/sdk');
  return withAdmission((work) => once<T>(transport, path, work ? { ...init, body: { ...(init.body as object), work } } : init));
}

async function once<T>(transport: PrivacyTransport, path: string, init: { token?: string; body?: unknown }): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const response = await transport.privacyFetch(`${DEPLOYMENT.apiUrl}${path}`, {
    method: init.body === undefined ? 'GET' : 'POST',
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) })
  });
  const reply = (await response.json()) as { ok: boolean; data?: T; error?: { code: string; message: string; admission?: unknown } };
  if (!reply.ok || reply.data === undefined) throw Object.assign(new Error(reply.error?.message ?? 'The request failed.'), { code: reply.error?.code ?? 'INTERNAL', admission: reply.error?.admission });
  return reply.data;
}

/** `pass` is a reviewer's single-use pass to reserved capacity; without one the public lane is used. */
export const createDemo = (t: PrivacyTransport, commitment: string, tokenHash: string, pass?: string | null) =>
  call<DemoSession>(t, '/v1/demo/sessions', { body: { commitment, tokenHash, ...(pass ? { pass } : {}) } });
export const demoStatus = (t: PrivacyTransport, sessionId: string, token: string) =>
  call<DemoStatus>(t, `/v1/demo/sessions/${sessionId}`, { token });
export const revokeDemo = (t: PrivacyTransport, sessionId: string, token: string) =>
  call<{ operationId: string; epoch: number }>(t, `/v1/demo/sessions/${sessionId}/revoke`, { token, body: {} });
