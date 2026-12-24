/**
 * The Saesame web application, built as it ships, in front of a real Worker, real contracts on a
 * local chain and real proofs.
 *
 * THIS IS NOT MIXNET EVIDENCE. The Nym packages are replaced at build time, in a copy, by a stand-in
 * that hands requests to the test, because a test machine cannot join the mixnet. The application
 * itself has no switch for this. Routing is shown only by the live runs.
 */
import { ENGINE } from './engine.ts';
import { type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { privateKeyToAccount } from 'viem/accounts';
import { commitmentOf, newHolderSecret } from '../../../packages/proofs/src/index.ts';
import { API, APP, CONSUMER, hex, startStack, type StackOptions } from '../../integration/support/stack.ts';

export { API, APP, CONSUMER };
export const RPC = 'https://rpc.saesame.test';
const root = fileURLToPath(new URL('../../..', import.meta.url));
export const SHOTS = join(root, 'evidence/private/web');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const STAND_IN = {
  'mix-fetch.js': `
export async function setupMixTunnel(options) { const reply = await window.__mix({ kind: 'setup', options }); if (reply.error) throw new Error(reply.error); window.__mixUp = true; }
export async function mixFetch(url, init) {
  const reply = await window.__mix({ kind: 'fetch', url, method: init.method, headers: init.headers, body: init.body });
  if (reply.error) throw new Error(reply.error);
  return new Response(reply.body, { status: reply.status, headers: reply.headers });
}`,
  'mix-tunnel.js': `
export async function getMixTunnel() { await window.__mix({ kind: 'load' }); }
export async function getTunnelState() { return { state: window.__mixUp ? 'ready' : 'disconnected' }; }
export async function disconnectMixTunnel() { window.__mixUp = false; }`
};

interface Mixed {
  kind: 'load' | 'setup' | 'fetch';
  options?: Record<string, unknown>;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

/** What Next.js needs to answer a move between pages with only the part that changed. */
const routing = (headers: Record<string, string>) => Object.fromEntries(Object.entries(headers).filter(([name]) => name === 'rsc' || name.startsWith('next-')));

async function until(ok: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await ok().catch(() => false)) return;
    await sleep(150);
  }
  throw new Error(`${what} did not start`);
}

/** `next start` for a built application, stopped by the handle it returns. */
export async function serve(dir: string, port: number) {
  const next = createRequire(join(dir, 'package.json')).resolve('next/dist/bin/next');
  const server = spawn(process.execPath, [next, 'start', '-p', String(port), '-H', '127.0.0.1'], { cwd: dir, stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  await until(async () => (await fetch(`${url}/icon.svg`)).status < 500, 'the web server');
  return { url, stop: () => void server.kill() };
}

/**
 * WebKit reports two things the others keep to themselves: that the made-up address of this copy has
 * no DNS entry, and prefetches of its own pages and circuit that were dropped when a page was left. The
 * next page fetches the circuit again; if it could not, no proof would be made and those checks fail.
 */
const noise = (text: string) =>
  ENGINE === 'webkit' && (/^Failed to preconnect to https:\/\/app\.saesame\.test\//.test(text) || /^\S*\/app\.saesame\.test\/(\S*[?&]_rsc=\S*|artifacts\/semaphore-10\.(wasm|zkey)) due to access control checks\.$/.test(text));

export async function startWeb({ chainPort, webPort, options = {} }: { chainPort: number; webPort: number; options?: StackOptions }) {
  mkdirSync(SHOTS, { recursive: true });
  const stack = await startStack(chainPort, options);

  // The shared demo group, as it exists on the live deployment.
  const secrets = Array.from({ length: 5 }, () => newHolderSecret());
  const shared = await stack.call<{ gateId: string }>('POST', '/v1/issuer/gates', {
    token: stack.adminToken,
    body: {
      name: 'shared-demo',
      title: 'Saesame demo research room',
      audiences: [APP],
      issuerStatement: 'Public demonstration.',
      resources: [{ id: 'field-notes', title: 'Field notes for members', audiences: [APP], body: 'You reached this page with a zero-knowledge membership proof.' }],
      actions: [{ name: 'workshop-seat', title: 'Workshop seat', deadline: Math.floor(Date.now() / 1000) + 86_400, capacity: 500 }],
      members: secrets.map((s) => commitmentOf(s).toString())
    }
  });
  if (!shared.data) throw new Error(`shared gate: ${shared.text}`);
  const { actionIdFor } = await import('../../../packages/types/src/index.ts');
  const publicOne = (label: string, i: number) => ({ label, secret: Buffer.from(secrets[i]!).toString('hex') });
  const demo = {
    gateId: shared.data.gateId,
    actionId: actionIdFor('workshop-seat'),
    credentials: ['A', 'B', 'C', 'D'].map((l, i) => publicOne(`Demo member ${l}`, i)),
    spares: [],
    claimed: [{ ...publicOne('Demo member D', 3), txHash: null }],
    revocable: publicOne('Revocation test member', 4)
  };

  // A copy at the same depth, so relative paths and the production configuration keep working.
  const app = join(root, 'tests', `.web-${webPort}`);
  rmSync(app, { recursive: true, force: true });
  cpSync(join(root, 'apps/web'), app, { recursive: true, filter: (src) => !/apps\/web\/(node_modules|\.next)(\/|$)/.test(src) });
  symlinkSync(join(root, 'apps/web/node_modules'), join(app, 'node_modules'));
  const deployment = readFileSync(join(app, 'src/lib/deployment.ts'), 'utf8')
    .replace(/registry: '0x[0-9a-fA-F]{40}'/, `registry: '${stack.chain.registry}'`)
    .replace(/actionGate: '0x[0-9a-fA-F]{40}'/, `actionGate: '${stack.chain.actionGate}'`)
    .replace(/verifier: '0x[0-9a-fA-F]{40}'/, `verifier: '${stack.chain.verifier}'`)
    .replace(/consumerOrigin: '[^']*'/, `consumerOrigin: '${CONSUMER}'`)
    .replace(/trustedIssuers: \[[^\]]*\]/, `trustedIssuers: ['${privateKeyToAccount(stack.issuerKey).address}']`);
  writeFileSync(join(app, 'src/lib/deployment.ts'), deployment);
  writeFileSync(join(app, 'src/lib/demo.json'), JSON.stringify(demo));
  mkdirSync(join(app, 'stand-in'));
  for (const [name, code] of Object.entries(STAND_IN)) writeFileSync(join(app, 'stand-in', name), code);
  const config = readFileSync(join(app, 'next.config.ts'), 'utf8');
  writeFileSync(
    join(app, 'next.config.ts'),
    config.replace('turbopack: { root: repoRoot }', "turbopack: { root: repoRoot, resolveAlias: { '@nymproject/mix-fetch': './stand-in/mix-fetch.js', '@nymproject/mix-tunnel': './stand-in/mix-tunnel.js' } }, typescript: { ignoreBuildErrors: true }")
  );
  const next = createRequire(join(app, 'package.json')).resolve('next/dist/bin/next');
  execFileSync(process.execPath, [next, 'build'], {
    cwd: app,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_SAESAME_API_URL: API, NEXT_PUBLIC_SAESAME_RPC_URL: RPC }
  });
  const server = await serve(app, webPort);

  const seen = { loads: 0, setups: [] as Array<Record<string, unknown>>, requests: [] as string[], escaped: [] as string[], pageErrors: [] as string[], consoleErrors: [] as string[] };
  /** Knobs a test turns: how many of the next tunnels fail. */
  const faults = { failSetups: 0 };

  async function carry(message: Mixed) {
    if (message.kind === 'load') {
      seen.loads += 1;
      return {};
    }
    if (message.kind === 'setup') {
      seen.setups.push(message.options ?? {});
      await sleep(250);
      if (faults.failSetups > 0) {
        faults.failSetups -= 1;
        return { error: 'no exit answered' };
      }
      return {};
    }
    const url = new URL(message.url);
    seen.requests.push(`${message.method} ${url.origin}${url.pathname}`);
    await sleep(60);
    let response: Response;
    if (url.origin === API) {
      response = (await stack.mf.dispatchFetch(message.url, { method: message.method, headers: message.headers, ...(message.body ? { body: message.body } : {}) })) as unknown as Response;
    } else if (url.origin === RPC) {
      response = await fetch(stack.chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: message.body! });
    } else {
      seen.escaped.push(message.url);
      return { error: 'destination unknown to the test' };
    }
    return { status: response.status, headers: { 'content-type': response.headers.get('content-type') ?? 'application/json' }, body: await response.text() };
  }

  /** A browser context in which the site is reached at its own origin and nothing else is. */
  async function open(browser: Browser, options: Parameters<Browser['newContext']>[0] = {}): Promise<BrowserContext> {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ...options });
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      // Scripts the page made itself, for its workers. WebKit reports them as requests.
      if (url.protocol === 'blob:') return route.fallback();
      if (url.origin !== APP) {
        seen.escaped.push(url.href);
        return route.abort();
      }
      const response = await fetch(`${server.url}${url.pathname}${url.search}`, { method: request.method(), headers: { accept: request.headers().accept ?? '*/*', ...routing(request.headers()) }, redirect: 'manual' });
      const headers = Object.fromEntries([...response.headers].filter(([k]) => !['content-encoding', 'content-length', 'transfer-encoding'].includes(k)));
      await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
    });
    await context.exposeBinding('__mix', (_source, message: Mixed) => carry(message));
    context.on('page', (page: Page) => {
      page.on('pageerror', (e) => void (noise(e.message) || seen.pageErrors.push(e.message.slice(0, 300))));
      page.on('console', (m) => {
        // One check opens a socket to a gateway that does not exist, to see that the page policy lets it.
        if (m.text().includes('wss://gateway.saesame.test:9001/')) return;
        if (noise(m.text())) return;
        if (m.type() === 'error' && !/Content Security Policy|violates the following|Fetch API cannot load|Failed to fetch|Failed to load resource|Content-Security-Policy|Cross-Origin Request Blocked/i.test(m.text())) seen.consoleErrors.push(m.text().slice(0, 300));
      });
    });
    return context;
  }

  let mining = true;
  let paused = false;
  const miner = (async () => {
    while (mining) {
      if (!paused) await stack.drain().catch(() => {});
      await sleep(500);
    }
  })();

  async function stop(): Promise<void> {
    mining = false;
    await miner;
    server.stop();
    await stack.stop();
    rmSync(app, { recursive: true, force: true });
  }

  const evm = (method: string, params: unknown[] = []) => stack.chain.publicClient.request({ method: method as never, params: params as never });
  /** Makes no block while held, so that a claim can be seen on its way. `block` adds one by hand. */
  const chain = {
    async hold() {
      paused = true;
      await evm('evm_setAutomine', [false]);
      await sleep(1500);
    },
    block: () => evm('anvil_mine', ['0x1']),
    async release() {
      await evm('evm_setAutomine', [true]);
      paused = false;
    }
  };
  /** Runs the relayer once, as the queue or the schedule would. */
  const relay = async () => {
    await (await stack.db()).prepare(`UPDATE job_runs SET last_started = 0 WHERE name = 'reconcile'`).run();
    await stack.call('POST', '/v1/internal/jobs/reconcile', { token: stack.schedulerToken });
  };
  return { stack, demo, seen, faults, open, stop, chain, relay, token: () => hex(32) };
}

export type Web = Awaited<ReturnType<typeof startWeb>>;

/** Runs named checks one after another, keeps going after a failure and reports every one. Given a browser, it keeps a picture of every open page at a failure. */
export function checks(browser?: Browser) {
  const results: Array<{ name: string; ok: boolean; ms: number; error?: string }> = [];
  return {
    results,
    async check(name: string, body: () => Promise<void>): Promise<void> {
      const started = Date.now();
      try {
        await body();
        results.push({ name, ok: true, ms: Date.now() - started });
        console.log(`ok   ${name} (${Date.now() - started} ms)`);
      } catch (error) {
        const message = String((error as Error).message).split('\n').slice(0, 14).join('\n');
        results.push({ name, ok: false, ms: Date.now() - started, error: message });
        console.log(`FAIL ${name} (${Date.now() - started} ms)\n${message}`);
        const pages = browser?.contexts().flatMap((c) => c.pages()) ?? [];
        for (const [i, page] of pages.entries()) await page.screenshot({ path: join(SHOTS, `failed-${results.length}-${i}.png`), fullPage: true }).catch(() => {});
      }
    }
  };
}
