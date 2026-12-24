/** The relay's HTTP surface: GET /health, and POST /rpc for the Saesame Worker. */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CONTRACTS, RELAYERS, TOKEN_SHA256 } from './config.ts';
import { allowed, forSponsor, rpcBody, type RpcRequest } from './policy.ts';

const MAX_BODY = 16 * 1024;
const PROBE_MS = 10 * 60_000;

export interface HandlerOptions {
  send: (body: string, sponsor?: boolean) => Promise<string>;
  tokenSha256?: string;
  /** Method, duration and outcome of each call. Never parameters or results. */
  log?: (event: Record<string, unknown>) => void;
  /** Called after an authorised call has been answered. */
  used?: () => void;
}

function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function authorised(header: string | undefined, digest: string): boolean {
  const token = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(header ?? '')?.[1];
  if (!token || digest.length !== 64) return false;
  return timingSafeEqual(createHash('sha256').update(token).digest(), Buffer.from(digest, 'hex'));
}

async function readBody(req: IncomingMessage): Promise<string | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += (part as Buffer).length;
    if (size > MAX_BODY) return null;
    parts.push(part as Buffer);
  }
  return Buffer.concat(parts).toString('utf8');
}

export function createHandler({ send, tokenSha256 = TOKEN_SHA256, log = () => {}, used = () => {} }: HandlerOptions) {
  let probe: { at: number; result: Promise<Record<string, unknown>> } | undefined;

  /** Asks the chain for its id through the tunnel. Cached, so anyone may look without cost. */
  function checkTunnel() {
    if (!probe || Date.now() - probe.at > PROBE_MS) {
      const started = Date.now();
      const result = send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] })).then(
        (text) => ({ tunnel: 'ok', chainId: Number((JSON.parse(text) as { result: string }).result), ms: Date.now() - started, checkedAt: new Date().toISOString() }),
        () => {
          probe = undefined;
          return { tunnel: 'unavailable', ms: Date.now() - started, checkedAt: new Date().toISOString() };
        }
      );
      probe = { at: started, result };
    }
    return probe.result;
  }

  /** A sponsor that fails is an answer like any other. It must not make the relay look down. */
  const askSponsor = async (request: RpcRequest): Promise<unknown> => {
    try {
      return JSON.parse(await send(JSON.stringify(request), true));
    } catch {
      return { jsonrpc: '2.0', id: request.id, error: { code: -32000, message: 'The gas sponsor did not answer.' } };
    }
  };

  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://relay');
    if (req.method === 'GET' && url.pathname === '/health') {
      const tunnel = url.searchParams.has('tunnel') ? await checkTunnel() : {};
      return reply(res, 200, { service: 'saesame-relay', route: 'nym-mixnet', relayers: RELAYERS, contracts: CONTRACTS, ...tunnel });
    }
    if (req.method !== 'POST' || url.pathname !== '/rpc') return reply(res, 404, { error: 'not found' });
    if (!authorised(req.headers.authorization, tokenSha256)) return reply(res, 401, { error: 'unauthorized' });
    const text = await readBody(req);
    let parsed: ReturnType<typeof rpcBody.safeParse> | null = null;
    try {
      parsed = text === null ? null : rpcBody.safeParse(JSON.parse(text));
    } catch {
      parsed = null;
    }
    if (!parsed?.success) return reply(res, 400, { error: 'invalid request' });
    const requests = [parsed.data].flat();
    if (!(await Promise.all(requests.map(allowed))).every(Boolean)) return reply(res, 403, { error: 'request not allowed' });
    const method = requests.map((r) => r.method).join(',');
    const started = Date.now();
    try {
      // The node's answer, errors and revert data included, passes through unchanged.
      const sponsored = requests.filter(forSponsor);
      let text: string;
      if (!sponsored.length) text = await send(JSON.stringify(parsed.data));
      else {
        const rest = requests.filter((r) => !sponsored.includes(r));
        const [paid, own] = await Promise.all([Promise.all(sponsored.map(askSponsor)), rest.length ? send(JSON.stringify(rest)).then((t) => [JSON.parse(t) as unknown].flat()) : []]);
        const answers = [...paid, ...own];
        text = JSON.stringify(Array.isArray(parsed.data) ? answers : answers[0]);
      }
      log({ event: 'rpc', method, ms: Date.now() - started, ok: true });
      used();
      reply(res, 200, text);
    } catch {
      log({ event: 'rpc', method, ms: Date.now() - started, ok: false });
      reply(res, 502, { jsonrpc: '2.0', id: requests[0]!.id, error: { code: -32000, message: 'The Nym tunnel did not answer. Nothing was sent by any other route.' } });
    }
  };
}
