/**
 * The only network path for protected holder flows (F1-F6).
 *
 * Invariants:
 *  - HTTPS only, to an explicit origin allowlist.
 *  - No request leaves unless the Nym tunnel reported ready.
 *  - There is no fallback: this module never references the platform fetch.
 *  - Redirects are refused, so an allowed host cannot bounce a request elsewhere.
 */

/**
 * idle: no tunnel yet. connecting: being built. ready: built and, with a probe URL, shown to carry
 * traffic. degraded: the last request through it got no answer; requests still go through Nym only.
 * failed: it could not be built or it dropped. closed: unusable for the rest of this page.
 */
export type TunnelStatus = 'idle' | 'connecting' | 'ready' | 'degraded' | 'failed' | 'closed';

export type TransportErrorCode =
  | 'TUNNEL_UNAVAILABLE'
  | 'TUNNEL_TIMEOUT'
  | 'DESTINATION_NOT_ALLOWED'
  | 'REDIRECT_REFUSED'
  | 'RESPONSE_TOO_LARGE'
  | 'REQUEST_NOT_ALLOWED';

/** A protected request was not made, or its response was refused. */
export class TransportError extends Error {
  readonly code: TransportErrorCode;
  constructor(code: TransportErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TransportError';
    this.code = code;
  }
}

/** The subset of the Nym SDK that the transport depends on. */
export interface MixDriver {
  /** Fetches and starts the Nym client code without contacting the Nym network. */
  load?(): Promise<void>;
  setup(options: MixDriverOptions): Promise<void>;
  /** Sends one request through it. */
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** 'ready' while the tunnel can carry traffic. */
  state(): Promise<string>;
  /** Closes the tunnel. */
  disconnect(): Promise<void>;
}

export interface MixDriverOptions {
  connectTimeoutMs: number;
  /** Exits to try before giving up. */
  iprMaxAttempts: number;
  /** How long one exit may take to answer one handshake. */
  iprAttemptTimeoutMs: number;
  preferredIpr?: string;
}

/** Traffic as observed by the transport: origin and status only, never paths or bodies. */
export interface TransportEvent {
  /** connecting, ready, degraded, failed, request, response, error or closed. */
  type: 'connecting' | 'ready' | 'degraded' | 'failed' | 'request' | 'response' | 'error' | 'closed';
  /** Origin only. Paths, queries, headers and bodies are never reported. */
  origin?: string;
  /** Duration. */
  ms?: number;
  /** HTTP status. */
  status?: number;
  /** Error code. */
  code?: TransportErrorCode;
}

/** Settings of the strict transport. There is no option to fall back to a direct connection. */
export interface TransportConfig {
  /** Exact origins, e.g. "https://api.example". */
  allowedOrigins: readonly string[];
  /**
   * Tunnel setup limit. By default it covers every exit attempt and 30 seconds to register with a
   * gateway: 180 seconds with the defaults below.
   */
  connectTimeoutMs?: number;
  /** Exits to try before giving up. Default 10. */
  iprMaxAttempts?: number;
  /** How long one exit may take to answer. Default 15 seconds. */
  iprAttemptTimeoutMs?: number;
  /** Per-request limit. Default 60 seconds. */
  requestTimeoutMs?: number;
  /** Response size limit. Default 512 KiB. */
  maxResponseBytes?: number;
  /** Pin a specific Nym exit. */
  preferredIpr?: string;
  /**
   * A small public resource on an allowed origin, fetched once through a new tunnel. A gateway can
   * come up and then carry nothing; with this set, `connect` succeeds only if the fetch is answered.
   */
  probeUrl?: string;
  /** Limit for that fetch. Default 20 seconds. */
  probeTimeoutMs?: number;
  /** Replace the Nym driver, for tests only. */
  driver?: MixDriver;
  /** Observes traffic by origin only. */
  onEvent?: (event: TransportEvent) => void;
}

export interface PrivacyRequestInit {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

/** The only network path for protected flows. */
export interface PrivacyTransport {
  /** Current tunnel state. */
  readonly status: TunnelStatus;
  /**
   * Loads the Nym client code ahead of time, so that `connect` starts at once. It contacts nothing
   * but your own host: no gateway, no directory and no exit until `connect`.
   */
  preload?(): Promise<void>;
  /** Builds the tunnel. On a degraded tunnel, sends the probe again to see whether it recovered. */
  connect(): Promise<void>;
  /** HTTPS GET or POST through Nym to an allowlisted origin. Throws instead of falling back. */
  privacyFetch(url: string, init?: PrivacyRequestInit): Promise<Response>;
  /** Closes the tunnel for good. */
  disconnect(): Promise<void>;
}

const FORBIDDEN_HEADERS = new Set(['cookie', 'referer', 'origin', 'x-forwarded-for']);

/**
 * The Nym client's own defaults are 5 exits and 6 seconds each. A round trip through the mixnet takes
 * seconds, so 6 gives up on exits that are only slow.
 */
const IPR_MAX_ATTEMPTS = 10;
const IPR_ATTEMPT_TIMEOUT_MS = 15_000;
/** Reading the directory and registering with a gateway, before the first exit is tried. */
const GATEWAY_SETUP_MS = 30_000;

const CLIENT_PREFIX = 'saesame-';
const STORE_PREFIX = 'wasm-client-storage-';

/**
 * A new Nym identity for every page load. Left alone, the SDK keeps one identity and gateway in the
 * browser under a fixed name: the entry gateway could then link a person's visits, and a gateway that
 * carries nothing would be chosen again after every reload. Stores left by earlier pages are deleted;
 * a lock held for the life of the page keeps other tabs from deleting this one.
 */
async function freshClientId(): Promise<string> {
  const id = CLIENT_PREFIX + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  const locks = globalThis.navigator?.locks;
  if (!locks || typeof indexedDB === 'undefined') return id;
  try {
    await new Promise<void>((held, refused) => {
      locks.request(id, () => (held(), new Promise<never>(() => {}))).catch(refused);
    });
    // Stores first, then locks: a tab takes its lock before it creates its store, so every store in
    // this list whose tab is open has its lock in the answer that follows.
    const stores = await indexedDB.databases();
    const live = new Set((await locks.query()).held?.map((lock) => lock.name));
    for (const { name } of stores) {
      if (!name?.startsWith(STORE_PREFIX)) continue;
      const owner = name.slice(STORE_PREFIX.length);
      // `smolmix-wasm` is the SDK's fixed default, left by earlier releases.
      if (owner === 'smolmix-wasm' || (owner.startsWith(CLIENT_PREFIX) && !live.has(owner))) indexedDB.deleteDatabase(name);
    }
  } catch {
    // Tidying up is best effort. The identity is new either way.
  }
  return id;
}

/** Loads the Nym SDK lazily so the 18 MB wasm chunk is split from the shell. */
export function nymMixDriver(): MixDriver {
  const load = () => import('@nymproject/mix-fetch');
  return {
    async load() {
      await load();
      // Starts the worker and compiles its wasm. Setup is what first opens a connection.
      await (await import('@nymproject/mix-tunnel')).getMixTunnel();
    },
    async setup({ connectTimeoutMs, iprMaxAttempts, iprAttemptTimeoutMs, preferredIpr }) {
      const sdk = await load();
      const clientId = await freshClientId();
      await sdk.setupMixTunnel({ clientId, connectTimeoutMs, iprMaxAttempts, iprAttemptTimeoutMs, forceTls: true, maxRedirects: 0, ...(preferredIpr ? { preferredIpr } : {}) });
    },
    async fetch(url, init) {
      const sdk = await load();
      return sdk.mixFetch(url, init);
    },
    async state() {
      const tunnel = await import('@nymproject/mix-tunnel');
      return (await tunnel.getTunnelState()).state;
    },
    async disconnect() {
      const tunnel = await import('@nymproject/mix-tunnel');
      await tunnel.disconnectMixTunnel();
    }
  };
}

function normaliseOrigin(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:') throw new TransportError('DESTINATION_NOT_ALLOWED', 'Allowlisted origins must use https');
  return url.origin;
}

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TransportError('TUNNEL_TIMEOUT', message)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/** Creates the strict Nym transport: HTTPS only, allowlisted origins only, no redirects, no fallback. */
export function createPrivacyTransport(config: TransportConfig): PrivacyTransport {
  const allowed = new Set(config.allowedOrigins.map(normaliseOrigin));
  const driver = config.driver ?? nymMixDriver();
  const iprMaxAttempts = config.iprMaxAttempts ?? IPR_MAX_ATTEMPTS;
  const iprAttemptTimeoutMs = config.iprAttemptTimeoutMs ?? IPR_ATTEMPT_TIMEOUT_MS;
  // An exit that is silent on both protocol versions costs two attempts' time. Ten answers are
  // covered, or five wholly silent exits: past that the gateway is the likelier fault, and only a
  // new page gets another one.
  const connectTimeoutMs = config.connectTimeoutMs ?? iprMaxAttempts * iprAttemptTimeoutMs + GATEWAY_SETUP_MS;
  const requestTimeoutMs = config.requestTimeoutMs ?? 60_000;
  const probeTimeoutMs = config.probeTimeoutMs ?? 20_000;
  const emit = config.onEvent ?? (() => {});
  const probe = config.probeUrl === undefined ? null : new URL(config.probeUrl);
  if (probe && (probe.protocol !== 'https:' || !allowed.has(probe.origin))) {
    throw new TransportError('DESTINATION_NOT_ALLOWED', 'The probe URL is not on the protected allowlist');
  }

  let status: TunnelStatus = 'idle';
  let connecting: Promise<void> | undefined;

  function fail(code: TransportErrorCode, message: string, cause?: unknown): TransportError {
    emit({ type: 'error', code });
    return new TransportError(code, message, cause === undefined ? undefined : { cause });
  }

  // Only a working tunnel moves between these two: a closed or dropped one stays as it is.
  function degrade(): void {
    if (status !== 'ready') return;
    status = 'degraded';
    emit({ type: 'degraded' });
  }
  function recover(): void {
    if (status !== 'degraded') return;
    status = 'ready';
    emit({ type: 'ready' });
  }

  const sendProbe = (target: URL) => withTimeout(driver.fetch(target.href, { method: 'GET', redirect: 'manual' }), probeTimeoutMs, 'No answer through the tunnel');

  async function recheck(): Promise<void> {
    if (probe) {
      try {
        await sendProbe(probe);
      } catch (error) {
        throw fail('TUNNEL_UNAVAILABLE', 'The tunnel is still not answering. Nothing was sent by any other route. Reload the page to get another gateway.', error);
      }
    }
    recover();
  }

  async function connect(): Promise<void> {
    if (status === 'ready') return;
    if (status === 'degraded') return recheck();
    if (status === 'closed') throw fail('TUNNEL_UNAVAILABLE', 'Tunnel was closed. Reload to start a new one.');
    connecting ??= (async () => {
      status = 'connecting';
      emit({ type: 'connecting' });
      const started = Date.now();
      try {
        const options: MixDriverOptions = { connectTimeoutMs, iprMaxAttempts, iprAttemptTimeoutMs };
        if (config.preferredIpr) options.preferredIpr = config.preferredIpr;
        try {
          await withTimeout(driver.setup(options), connectTimeoutMs, 'Nym tunnel setup timed out');
          if ((await driver.state()) !== 'ready') throw new Error('tunnel not ready after setup');
        } catch (error) {
          status = 'failed';
          emit({ type: 'failed', ms: Date.now() - started });
          throw fail('TUNNEL_UNAVAILABLE', 'Nym tunnel unavailable. Protected requests are blocked.', error);
        }
        if (probe) {
          try {
            // Any HTTP answer shows the tunnel carries traffic.
            await sendProbe(probe);
          } catch (error) {
            // The Nym tunnel cannot be rebuilt in the same page, so a dead one is closed for good.
            status = 'closed';
            emit({ type: 'failed', ms: Date.now() - started });
            void driver.disconnect().catch(() => {});
            throw fail('TUNNEL_UNAVAILABLE', 'The tunnel came up but carried nothing. Nothing was sent by any other route. Reload the page to try another gateway.', error);
          }
        }
        status = 'ready';
        emit({ type: 'ready', ms: Date.now() - started });
      } finally {
        connecting = undefined;
      }
    })();
    return connecting;
  }

  async function privacyFetch(url: string, init: PrivacyRequestInit = {}): Promise<Response> {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      throw fail('DESTINATION_NOT_ALLOWED', 'Protected requests need an absolute URL');
    }
    if (target.protocol !== 'https:' || !allowed.has(target.origin) || target.username || target.password) {
      throw fail('DESTINATION_NOT_ALLOWED', 'Destination is not on the protected allowlist');
    }
    const method = init.method ?? 'GET';
    if (method !== 'GET' && method !== 'POST') throw fail('REQUEST_NOT_ALLOWED', 'Only GET and POST are supported');
    const headers: Record<string, string> = { accept: 'application/json' };
    for (const [name, value] of Object.entries(init.headers ?? {})) {
      const lower = name.toLowerCase();
      if (FORBIDDEN_HEADERS.has(lower)) throw fail('REQUEST_NOT_ALLOWED', `Header ${lower} is not allowed`);
      headers[lower] = value;
    }

    if (status !== 'ready' && status !== 'degraded') throw fail('TUNNEL_UNAVAILABLE', 'Nym tunnel is not ready. Protected requests are blocked.');
    if ((await driver.state()) !== 'ready') {
      status = 'failed';
      throw fail('TUNNEL_UNAVAILABLE', 'Nym tunnel dropped. Protected requests are blocked.');
    }

    const started = Date.now();
    emit({ type: 'request', origin: target.origin });
    const requestInit: RequestInit = { method, headers, redirect: 'manual' };
    if (init.body !== undefined) requestInit.body = init.body;

    let response: Response;
    try {
      response = await withTimeout(driver.fetch(target.href, requestInit), init.timeoutMs ?? requestTimeoutMs, 'Request through Nym timed out');
    } catch (error) {
      degrade();
      if (error instanceof TransportError) throw fail(error.code, error.message);
      throw fail('TUNNEL_UNAVAILABLE', 'Request through Nym failed. It was not retried or sent directly.', error);
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400) || response.redirected) {
      throw fail('REDIRECT_REFUSED', 'The protected origin attempted a redirect');
    }
    recover();
    const limit = init.maxResponseBytes ?? config.maxResponseBytes ?? 512 * 1024;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > limit) throw fail('RESPONSE_TOO_LARGE', 'Protected response exceeded the size limit');
    emit({ type: 'response', origin: target.origin, status: response.status, ms: Date.now() - started });
    const bodyless = response.status === 204 || response.status === 205;
    return new Response(bodyless ? null : bytes, { status: response.status, statusText: response.statusText, headers: response.headers });
  }

  return {
    get status() {
      return status;
    },
    preload: async () => driver.load?.(),
    connect,
    privacyFetch,
    async disconnect() {
      if (status === 'idle' || status === 'closed') {
        status = 'closed';
        return;
      }
      status = 'closed';
      emit({ type: 'closed' });
      await driver.disconnect();
    }
  };
}
