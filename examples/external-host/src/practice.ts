/**
 * Practice memberships. A real member gets in by invitation; so that anyone can try this
 * application, the service can also create a throwaway gate containing the visitor and nineteen
 * fictional members. These three calls are that facility, sent through the same strict transport.
 */
import type { PrivacyTransport } from '@saesame/sdk';
import { API } from './config.js';

export interface PracticeSession {
  sessionId: string;
  gateId: `0x${string}`;
  actionId: `0x${string}`;
  expiresAt: number;
}

export type PracticeStage = 'creating' | 'ready' | 'revoking' | 'revoked' | 'failed';

/** Repeats a request with proof of work when the service is busy or asks for it. */
async function call<T>(transport: PrivacyTransport, path: string, init: { token?: string; body?: unknown } = {}): Promise<T> {
  const { withAdmission } = await import('@saesame/sdk');
  return withAdmission((work) => once<T>(transport, path, work ? { ...init, body: { ...(init.body as object), work } } : init));
}

async function once<T>(transport: PrivacyTransport, path: string, init: { token?: string; body?: unknown }): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const response = await transport.privacyFetch(`${API}${path}`, {
    method: init.body === undefined ? 'GET' : 'POST',
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) })
  });
  const reply = (await response.json()) as { ok: boolean; data?: T; error?: { code: string; message: string; admission?: unknown } };
  if (!reply.ok || reply.data === undefined) {
    throw Object.assign(new Error(reply.error?.message ?? 'The request failed.'), { code: reply.error?.code ?? 'INTERNAL', admission: reply.error?.admission });
  }
  return reply.data;
}

export const startPractice = (t: PrivacyTransport, commitment: string, tokenHash: string) =>
  call<PracticeSession>(t, '/v1/demo/sessions', { body: { commitment, tokenHash } });
export const practiceStatus = (t: PrivacyTransport, sessionId: string, token: string) =>
  call<{ stage: PracticeStage }>(t, `/v1/demo/sessions/${sessionId}`, { token });
export const revokePractice = (t: PrivacyTransport, sessionId: string, token: string) =>
  call<{ epoch: number }>(t, `/v1/demo/sessions/${sessionId}/revoke`, { token, body: {} });
