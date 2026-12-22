// Browser side of the routing benchmark. One SDK client, one of two drivers: the production Nym
// driver, or a direct-fetch driver that exists only here, for the baseline. Everything above the
// driver is the same code, so the two routes carry identical requests. Fixtures are synthetic.
import { createPrivacyTransport, nymMixDriver, type MixDriver } from '../../../packages/nym-transport/src/index.ts';
import { withAdmission } from '../../../packages/sdk/src/admission.ts';
import { createSaesameClient, type Access, type Claim } from '../../../packages/sdk/src/client.ts';
import { commitmentOf, newHolderSecret } from '../../../packages/proofs/src/index.ts';

const API = 'https://saesame-api.delealufejoel.workers.dev';
const RPC = 'https://bsc-testnet-rpc.publicnode.com';
const ECHO = 'https://api.ipify.org';
const AUDIENCE = 'https://saesame.vercel.app';
const ROUTE = new URLSearchParams(location.search).get('route') === 'direct' ? 'direct' : 'nym';

export interface Sample {
  flow: string;
  request: string;
  ms: number;
  ok: boolean;
  sent: number;
  received: number;
  error?: string;
}
let samples: Sample[] = [];

function classify(url: string, init: RequestInit): [string, string] {
  const path = new URL(url).pathname;
  if (url.startsWith(ECHO)) return ['ip', 'echo'];
  if (url.startsWith(RPC)) return ['F1', (JSON.parse(String(init.body)) as { method: string }).method];
  if (path === '/v1/challenges') return ['F2', 'challenge'];
  if (path.includes('/snapshots/')) return ['F3', 'snapshot'];
  if (path.startsWith('/v1/gates/')) return ['F2', 'policy'];
  if (path === '/v1/verify') return ['F4', 'verify'];
  if (path.startsWith('/v1/resources/')) return ['F5', 'resource'];
  if (path.startsWith('/v1/redemptions')) return ['F6', init.method === 'POST' ? 'submit' : 'status'];
  return ['setup', path.replace(/[0-9a-f]{32}/, ':id')];
}

/** Times a request through to the last byte of its body. */
function timed(driver: MixDriver): MixDriver {
  return {
    ...driver,
    async fetch(url, init) {
      const [flow, request] = classify(url, init);
      const sent = init.body ? new TextEncoder().encode(String(init.body)).length : 0;
      const started = performance.now();
      try {
        const response = await driver.fetch(url, init);
        const body = await response.arrayBuffer();
        samples.push({ flow, request, ms: performance.now() - started, ok: response.ok, sent, received: body.byteLength, ...(response.ok ? {} : { error: `HTTP_${response.status}` }) });
        return new Response(body, { status: response.status, headers: response.headers });
      } catch (error) {
        samples.push({ flow, request, ms: performance.now() - started, ok: false, sent, received: 0, error: (error as Error).name });
        throw error;
      }
    }
  };
}

const direct: MixDriver = {
  setup: async () => {},
  fetch: (url, init) => fetch(url, init),
  state: async () => 'ready',
  disconnect: async () => {}
};

const transport = createPrivacyTransport({ allowedOrigins: [API, RPC, ECHO], driver: timed(ROUTE === 'nym' ? nymMixDriver() : direct), requestTimeoutMs: 90_000 });
const file = async (name: string) => new Uint8Array(await (await fetch(`/artifacts/${name}`)).arrayBuffer());
const client = createSaesameClient({
  transport,
  apiUrl: API,
  rpcUrl: RPC,
  contracts: { registry: '0x74055543c6feb299eec7a2c9e730eddf72d7eba8', actionGate: '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1' },
  audience: AUDIENCE,
  trustedIssuers: ['0xC27F0982e0F170412BCE0884D08012bf6b5a05F0'],
  loadArtifacts: async () => ({ wasm: await file('semaphore-10.wasm'), zkey: await file('semaphore-10.zkey') })
});

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (v: string) => Uint8Array.from(v.match(/../g)!, (x) => parseInt(x, 16));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const api = <T,>(path: string, init: { token?: string; body?: unknown } = {}): Promise<T> =>
  withAdmission((work) => once<T>(path, work ? { ...init, body: { ...(init.body as object), work } } : init));

async function once<T>(path: string, init: { token?: string; body?: unknown }): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const response = await transport.privacyFetch(`${API}${path}`, { method: init.body === undefined ? 'GET' : 'POST', headers, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
  const reply = (await response.json()) as { ok: boolean; data: T; error?: { code: string; admission?: unknown } };
  if (!reply.ok) throw Object.assign(new Error(reply.error?.code), { admission: reply.error?.admission });
  return reply.data;
}

export interface Fixture {
  secret: string;
  gateId: `0x${string}`;
  claim: Claim;
}

let access: Access | null = null;

const bench = {
  async connect() {
    const started = performance.now();
    await client.connect();
    return performance.now() - started;
  },
  /** A demo session of its own, redeemed once so that there is a status to read. */
  async fixture(): Promise<Fixture> {
    const secret = newHolderSecret();
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const tokenHash = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
    const session = await api<{ sessionId: string; gateId: `0x${string}`; actionId: `0x${string}` }>('/v1/demo/sessions', { body: { commitment: commitmentOf(secret).toString(), tokenHash } });
    for (let i = 0; ; i++) {
      const view = await api<{ stage: string }>(`/v1/demo/sessions/${session.sessionId}`, { token });
      if (view.stage === 'ready') break;
      if (view.stage === 'failed' || i > 80) throw new Error('fixture gate did not become ready');
      await pause(3000);
    }
    const claim = await client.submitClaim(await client.prepareClaim({ gateId: session.gateId, actionId: session.actionId, secret }));
    for (let i = 0; ; i++) {
      const view = await client.getRedemptionStatus(claim);
      if (view.status === 'confirmed') break;
      if (view.status === 'rejected' || i > 80) throw new Error('fixture redemption did not confirm');
      await pause(3000);
    }
    return { secret: hex(secret), gateId: session.gateId, claim };
  },
  /** One pass over all six flows. */
  async trial(fixture: Fixture) {
    samples = [];
    let proofMs = 0;
    let error: string | null = null;
    try {
      let proving = 0;
      access = await client.proveAccess({ gateId: fixture.gateId, secret: unhex(fixture.secret), onProving: () => (proving = performance.now()) });
      const verify = samples.find((s) => s.flow === 'F4');
      proofMs = performance.now() - proving - (verify?.ms ?? 0);
      await client.fetchResource(access, access.resources[0]!.id);
      await client.getRedemptionStatus(fixture.claim);
    } catch (cause) {
      error = (cause as { code?: string }).code ?? (cause as Error).name;
    }
    return { samples, proofMs, error };
  },
  async sourceIp() {
    return ((await (await transport.privacyFetch(`${ECHO}/?format=json`)).json()) as { ip: string }).ip;
  }
};

export type Bench = typeof bench;
(window as unknown as { bench: Bench }).bench = bench;
