import { TransportError, type PrivacyTransport } from '@saesame/nym-transport';
import type { Envelope } from '@saesame/types';
import { withAdmission } from './admission.ts';
import { SaesameError } from './errors.ts';

/** The six protected flows: chain reads, policy and challenge, snapshot, verification, content, redemption. */
export type Flow = 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6';

/** Progress of one protected step, safe to log. */
export interface StepEvent {
  /** Which protected flow. */
  flow: Flow;
  /** Human-readable step name. */
  label: string;
  /** start, done or failed. */
  phase: 'start' | 'done' | 'failed';
  /** Duration once finished. */
  ms?: number;
  /** Error code if it failed. */
  code?: string;
}
/** Receives step events. */
export type StepListener = (event: StepEvent) => void;

/** Times one protected step and reports it without paths, identifiers or payloads. */
export async function step<T>(listener: StepListener | undefined, flow: Flow, label: string, work: () => Promise<T>): Promise<T> {
  const started = Date.now();
  listener?.({ flow, label, phase: 'start' });
  try {
    const result = await work();
    listener?.({ flow, label, phase: 'done', ms: Date.now() - started });
    return result;
  } catch (error) {
    const code = error instanceof SaesameError || error instanceof TransportError ? error.code : 'INTERNAL';
    listener?.({ flow, label, phase: 'failed', ms: Date.now() - started, code });
    throw error;
  }
}

export function apiCaller(transport: PrivacyTransport, apiUrl: string) {
  const base = apiUrl.replace(/\/+$/, '');

  async function send(path: string, init: { body?: unknown; token?: string | undefined } = {}): Promise<Response> {
    const headers: Record<string, string> = {};
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    if (init.body === undefined) return transport.privacyFetch(`${base}${path}`, { method: 'GET', headers });
    headers['content-type'] = 'application/json';
    return transport.privacyFetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(init.body) });
  }

  async function call<T>(path: string, init: { body?: unknown; token?: string | undefined } = {}): Promise<T> {
    return withAdmission((work) => once<T>(path, work ? { ...init, body: { ...(init.body as object), work } } : init));
  }

  async function once<T>(path: string, init: { body?: unknown; token?: string | undefined }): Promise<T> {
    const response = await send(path, init);
    let envelope: Envelope<T>;
    try {
      envelope = (await response.json()) as Envelope<T>;
    } catch (cause) {
      throw new SaesameError('INTERNAL', `Unreadable response (${response.status}).`, { cause });
    }
    if (!envelope.ok || envelope.data === undefined) throw new SaesameError(envelope.error?.code ?? 'INTERNAL', undefined, { admission: envelope.error?.admission });
    return envelope.data;
  }

  /** Raw bytes, for documents whose hash is anchored on chain. */
  async function text(path: string): Promise<string> {
    const response = await send(path);
    if (!response.ok) throw new SaesameError(response.status === 404 ? 'NOT_FOUND' : 'INTERNAL');
    return response.text();
  }

  return { call, text };
}
