// Policy tests for the transport. The driver here is a TEST DOUBLE: these tests
// say nothing about real mixnet routing (see tests/routing for that).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrivacyTransport, nymMixDriver, TransportError, type MixDriver } from './index.ts';

const sdkSetup = vi.hoisted(() => vi.fn(async (_options: Record<string, unknown>) => {}));
const sdkLoad = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@nymproject/mix-fetch', () => ({ setupMixTunnel: sdkSetup, mixFetch: vi.fn() }));
vi.mock('@nymproject/mix-tunnel', () => ({ getMixTunnel: sdkLoad, getTunnelState: async () => ({ state: 'ready' }), disconnectMixTunnel: vi.fn() }));

function double(overrides: Partial<MixDriver> = {}): MixDriver & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    setup: async () => {},
    state: async () => 'ready',
    disconnect: async () => {},
    fetch: async (url) => {
      calls.push(url);
      return new Response('{"ok":true}', { status: 200 });
    },
    ...overrides
  };
}

const ORIGIN = 'https://api.example';
let platformFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  platformFetch = vi.fn(async () => new Response('direct'));
  vi.stubGlobal('fetch', platformFetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const codeOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    expect(error).toBeInstanceOf(TransportError);
    return (error as TransportError).code;
  }
  throw new Error('expected rejection');
};

describe('privacyFetch fail-closed policy', () => {
  it('checks a new tunnel with one request before reporting it ready', async () => {
    const driver = double();
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN], probeUrl: `${ORIGIN}/v1/health`, driver });
    await t.connect();
    expect(t.status).toBe('ready');
    expect(driver.calls).toEqual([`${ORIGIN}/v1/health`]);
  });

  it('closes a tunnel that carries nothing and stays blocked', async () => {
    let closed = 0;
    const driver = double({ fetch: () => new Promise<Response>(() => {}), disconnect: async () => void (closed += 1) });
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN], probeUrl: `${ORIGIN}/v1/health`, probeTimeoutMs: 20, driver });
    expect(await codeOf(t.connect())).toBe('TUNNEL_UNAVAILABLE');
    expect(t.status).toBe('closed');
    expect(closed).toBe(1);
    expect(await codeOf(t.privacyFetch(`${ORIGIN}/v1/x`))).toBe('TUNNEL_UNAVAILABLE');
    expect(await codeOf(t.connect())).toBe('TUNNEL_UNAVAILABLE');
    expect(platformFetch).not.toHaveBeenCalled();
  });

  it('reports a degraded tunnel after an unanswered request and recovers on the next answer', async () => {
    let answering = true;
    const events: string[] = [];
    const driver = double({ fetch: async () => (answering ? new Response('{}') : Promise.reject(new Error('lost'))) });
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN], probeUrl: `${ORIGIN}/v1/health`, driver, onEvent: (e) => events.push(e.type) });
    await t.connect();

    answering = false;
    expect(await codeOf(t.privacyFetch(`${ORIGIN}/v1/x`))).toBe('TUNNEL_UNAVAILABLE');
    expect(t.status).toBe('degraded');
    // Checking again while it is still silent keeps it degraded rather than claiming it works.
    expect(await codeOf(t.connect())).toBe('TUNNEL_UNAVAILABLE');
    expect(t.status).toBe('degraded');

    answering = true;
    await t.connect();
    expect(t.status).toBe('ready');

    answering = false;
    await codeOf(t.privacyFetch(`${ORIGIN}/v1/x`));
    answering = true;
    expect((await t.privacyFetch(`${ORIGIN}/v1/x`)).status).toBe(200);
    expect(t.status).toBe('ready');
    expect(events.filter((e) => e === 'degraded')).toHaveLength(2);
    expect(platformFetch).not.toHaveBeenCalled();
  });

  it('refuses a probe outside the allowlist', () => {
    expect(() => createPrivacyTransport({ allowedOrigins: [ORIGIN], probeUrl: 'https://other.example/x', driver: double() })).toThrow(TransportError);
  });

  it('blocks before the tunnel is ready and never touches platform fetch', async () => {
    const driver = double();
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN], driver });
    expect(await codeOf(t.privacyFetch(`${ORIGIN}/v1/x`))).toBe('TUNNEL_UNAVAILABLE');
    expect(driver.calls).toEqual([]);
    expect(platformFetch).not.toHaveBeenCalled();
  });

  it('stays blocked when setup fails', async () => {
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN], driver: double({ setup: async () => { throw new Error('gateway'); } }) });
    expect(await codeOf(t.connect())).toBe('TUNNEL_UNAVAILABLE');
    expect(t.status).toBe('failed');
    expect(await codeOf(t.privacyFetch(`${ORIGIN}/v1/x`))).toBe('TUNNEL_UNAVAILABLE');
    expect(platformFetch).not.toHaveBeenCalled();
  });

  it('blocks when the tunnel drops mid-session', async () => {
    let state = 'ready';
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN], driver: double({ state: async () => state }) });
    await t.connect();
    state = 'failed';
    expect(await codeOf(t.privacyFetch(`${ORIGIN}/v1/x`))).toBe('TUNNEL_UNAVAILABLE');
    expect(platformFetch).not.toHaveBeenCalled();
  });

  it('does not retry or fall back when the mixnet request errors', async () => {
    let attempts = 0;
    const t = createPrivacyTransport({
      allowedOrigins: [ORIGIN],
      driver: double({ fetch: async () => { attempts++; throw new Error('reset'); } })
    });
    await t.connect();
    expect(await codeOf(t.privacyFetch(`${ORIGIN}/v1/x`, { method: 'POST', body: '{}' }))).toBe('TUNNEL_UNAVAILABLE');
    expect(attempts).toBe(1);
    expect(platformFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['plain http', 'http://api.example/v1'],
    ['other host', 'https://evil.example/v1'],
    ['lookalike suffix', 'https://api.example.evil.test/v1'],
    ['other port', 'https://api.example:8443/v1'],
    ['url credentials', 'https://user:pw@api.example/v1'],
    ['relative', '/v1/x']
  ])('refuses %s', async (_name, url) => {
    const driver = double();
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN], driver });
    await t.connect();
    expect(await codeOf(t.privacyFetch(url))).toBe('DESTINATION_NOT_ALLOWED');
    expect(driver.calls).toEqual([]);
  });

  it('refuses redirects, oversize responses and cookie headers', async () => {
    const redirect = createPrivacyTransport({
      allowedOrigins: [ORIGIN],
      driver: double({ fetch: async () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } }) })
    });
    await redirect.connect();
    expect(await codeOf(redirect.privacyFetch(`${ORIGIN}/a`))).toBe('REDIRECT_REFUSED');

    const big = createPrivacyTransport({ allowedOrigins: [ORIGIN], maxResponseBytes: 4, driver: double() });
    await big.connect();
    expect(await codeOf(big.privacyFetch(`${ORIGIN}/a`))).toBe('RESPONSE_TOO_LARGE');
    expect(await codeOf(big.privacyFetch(`${ORIGIN}/a`, { headers: { Cookie: 'x=1' } }))).toBe('REQUEST_NOT_ALLOWED');
  });

  it('times out a hung request', async () => {
    const t = createPrivacyTransport({
      allowedOrigins: [ORIGIN],
      requestTimeoutMs: 20,
      driver: double({ fetch: () => new Promise<Response>(() => {}) })
    });
    await t.connect();
    expect(await codeOf(t.privacyFetch(`${ORIGIN}/a`))).toBe('TUNNEL_TIMEOUT');
  });

  it('reports origins only in events', async () => {
    const events: string[] = [];
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN], driver: double(), onEvent: (e) => events.push(JSON.stringify(e)) });
    await t.connect();
    await t.privacyFetch(`${ORIGIN}/v1/secret-path?q=1`, { headers: { authorization: 'Bearer token' } });
    expect(events.join()).not.toMatch(/secret-path|Bearer|q=1/);
  });
});

describe('Nym client identity', () => {
  it('is new for every connection, and stores left by closed pages are deleted', async () => {
    const deleted: string[] = [];
    const held: Array<{ name: string }> = [{ name: 'saesame-other-tab' }];
    vi.stubGlobal('navigator', {
      locks: {
        request: (name: string, work: () => Promise<unknown>) => (held.push({ name }), work(), new Promise(() => {})),
        query: async () => ({ held })
      }
    });
    vi.stubGlobal('indexedDB', {
      // A tab that opens while the list is being read takes its lock before its store appears.
      databases: async () => {
        held.push({ name: 'saesame-just-opened' });
        return ['smolmix-wasm', 'saesame-gone', 'saesame-other-tab', 'saesame-just-opened'].map((owner) => ({ name: `wasm-client-storage-${owner}` })).concat({ name: 'someone-elses' });
      },
      deleteDatabase: (name: string) => deleted.push(name)
    });
    const driver = nymMixDriver();
    const options = { connectTimeoutMs: 1000, iprMaxAttempts: 1, iprAttemptTimeoutMs: 1000 };
    await driver.setup(options);
    await driver.setup(options);
    const [first, second] = sdkSetup.mock.calls.map(([given]) => given.clientId as string);
    expect(first).toMatch(/^saesame-[0-9a-f]{16}$/);
    expect(second).not.toBe(first);
    expect([...new Set(deleted)]).toEqual(['wasm-client-storage-smolmix-wasm', 'wasm-client-storage-saesame-gone']);
  });

  it('loads the client code without setting up a tunnel', async () => {
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN], probeUrl: `${ORIGIN}/v1/health` });
    await t.preload?.();
    expect(sdkLoad).toHaveBeenCalledTimes(1);
    expect(sdkSetup).not.toHaveBeenCalled();
    expect(t.status).toBe('idle');
    expect(platformFetch).not.toHaveBeenCalled();
  });

  it('tries ten exits for fifteen seconds each, inside a limit that covers them', async () => {
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN] });
    await t.connect();
    expect(sdkSetup).toHaveBeenCalledTimes(1);
    const [options] = sdkSetup.mock.calls[0]!;
    expect(options).toMatchObject({ iprMaxAttempts: 10, iprAttemptTimeoutMs: 15_000, forceTls: true, maxRedirects: 0 });
    expect(options.connectTimeoutMs).toBeGreaterThanOrEqual(10 * 15_000);
  });

  it('gives up a tunnel that is still being built at the overall limit', async () => {
    const t = createPrivacyTransport({ allowedOrigins: [ORIGIN], connectTimeoutMs: 20, driver: double({ setup: () => new Promise<void>(() => {}) }) });
    expect(await codeOf(t.connect())).toBe('TUNNEL_UNAVAILABLE');
    expect(t.status).toBe('failed');
    expect(platformFetch).not.toHaveBeenCalled();
  });
});
