/**
 * Field Library in a real browser against a real Worker, real contracts on a local chain and real
 * proofs, under the production security policy.
 *
 * THIS IS NOT MIXNET EVIDENCE. The Nym driver is replaced by a stand-in that hands requests to
 * this test, because a test machine cannot join the mixnet. Routing is shown only by the live runs
 * (tests/e2e/consumer.ts). What this run covers is the application: navigation, access,
 * redemption, refusals, recovery, reviewer passes, layout and accessibility.
 *
 *   pnpm test:library
 */
import { chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { build as esbuild } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { privateKeyToAccount } from 'viem/accounts';
import { API, CONSUMER, startStack } from '../integration/support/stack.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const app = join(root, 'examples/external-host');
const RPC = 'https://rpc.saesame.test';
const SHOTS = join(root, 'evidence/private/field-library');
mkdirSync(SHOTS, { recursive: true });

const stack = await startStack(8977);
const work = mkdtempSync(join(tmpdir(), 'field-library-'));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/* --- the application, built as it ships, with the test chain's addresses and a stand-in mixnet --- */

const config = (rpc: string) => `export const API = '${API}';
export const RPC = '${rpc}';
export const SITE = '${CONSUMER}';
export const REGISTRY = '${stack.chain.registry}';
export const ACTION_GATE = '${stack.chain.actionGate}';
export const TRUSTED_ISSUER = '${privateKeyToAccount(stack.issuerKey).address}';
export const GRANT_KEY = ${JSON.stringify(stack.grantKey)};
`;
writeFileSync(join(work, 'config.ts'), config(RPC));
writeFileSync(join(work, 'config.desk.ts'), config(stack.chain.url));

const STAND_IN: Record<string, string> = {
  '@nymproject/mix-fetch': `
    export async function setupMixTunnel() { const reply = await window.__mix({ kind: 'setup' }); if (reply.error) throw new Error(reply.error); window.__mixDown = false; }
    export async function mixFetch(url, init) {
      const reply = await window.__mix({ kind: 'fetch', url, method: init.method, headers: init.headers, body: init.body });
      if (reply.error) throw new Error(reply.error);
      return new Response(reply.body, { status: reply.status, headers: reply.headers });
    }`,
  '@nymproject/mix-tunnel': `
    export async function getMixTunnel() {}
    export async function getTunnelState() { return { state: window.__mixDown ? 'disconnected' : 'ready' }; }
    export async function disconnectMixTunnel() { window.__mixDown = true; }`
};

// The circuit files come from the installed SDK, as in the application's own build.
execFileSync(process.execPath, ['copy-artifacts.mjs'], { cwd: app });
const vite = (await import(pathToFileURL(join(app, 'node_modules/vite/dist/node/index.js')).href)) as { build: (config: unknown) => Promise<unknown> };
await vite.build({
  configFile: false,
  root: app,
  logLevel: 'error',
  define: { global: 'globalThis' },
  build: { target: 'es2023', chunkSizeWarningLimit: 24_000, assetsInlineLimit: 0, outDir: join(work, 'dist'), emptyOutDir: true },
  plugins: [
    {
      name: 'test-stand-ins',
      enforce: 'pre',
      resolveId(id: string, importer?: string) {
        if (STAND_IN[id]) return `\0stand-in:${id}`;
        if (/^\.\.?\/config\.js$/.test(id) && importer?.startsWith(join(app, 'src'))) return join(work, 'config.ts');
        return null;
      },
      load(id: string) {
        return id.startsWith('\0stand-in:') ? STAND_IN[id.slice('\0stand-in:'.length)] : null;
      }
    }
  ]
});

await esbuild({
  entryPoints: [join(app, 'api/desk.ts')],
  outfile: join(work, 'desk.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'error',
  nodePaths: [join(app, 'node_modules')],
  plugins: [{ name: 'test-config', setup: (b) => b.onResolve({ filter: /\/config\.js$/ }, (args) => (args.importer.startsWith(app) ? { path: join(work, 'config.desk.ts') } : null)) }]
});
const desk = (await import(pathToFileURL(join(work, 'desk.mjs')).href)) as { POST: (request: Request) => Promise<Response> };

/* --- the network the browser sees --- */

const shipped = JSON.parse(readFileSync(join(app, 'vercel.json'), 'utf8')) as { headers: Array<{ headers: Array<{ key: string; value: string }> }> };
const HEADERS = Object.fromEntries(shipped.headers[0]!.headers.map((h) => [h.key.toLowerCase(), h.value.replaceAll('https://saesame-consumer.vercel.app', CONSUMER)]));
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.zkey': 'application/octet-stream' };

interface Mixed {
  kind: 'setup' | 'fetch';
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

const seen = { setups: 0, requests: [] as string[], escaped: [] as string[], pageErrors: [] as string[], consoleErrors: [] as string[] };
/** When set, the next matching request is carried out and its answer thrown away. */
let loseAnswerTo: RegExp | null = null;
/** How many of the next tunnels fail to come up. */
let failSetups = 0;

async function carry(message: Mixed) {
  if (message.kind === 'setup') {
    seen.setups += 1;
    await sleep(300);
    if (failSetups > 0) {
      failSetups -= 1;
      return { error: 'no exit answered' };
    }
    return { status: 200, headers: {}, body: '' };
  }
  const url = new URL(message.url);
  seen.requests.push(`${message.method} ${url.origin}${url.pathname}`);
  await sleep(120);
  let response: Response;
  if (url.origin === API) {
    response = (await stack.mf.dispatchFetch(message.url, { method: message.method, headers: message.headers, ...(message.body ? { body: message.body } : {}) })) as unknown as Response;
  } else if (url.origin === RPC) {
    response = await fetch(stack.chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: message.body! });
  } else if (url.origin === CONSUMER && url.pathname === '/api/desk') {
    response = await desk.POST(new Request(message.url, { method: 'POST', headers: message.headers, body: message.body! }));
  } else {
    seen.escaped.push(message.url);
    return { error: 'destination unknown to the test' };
  }
  const body = await response.text();
  if (loseAnswerTo?.test(`${message.method} ${url.pathname}`)) {
    loseAnswerTo = null;
    return { error: 'the answer was lost on the way back' };
  }
  return { status: response.status, headers: { 'content-type': response.headers.get('content-type') ?? 'application/json' }, body };
}

const browser = await chromium.launch();

async function open(viewport = { width: 1280, height: 900 }): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    // Anything else reaching the network would be a request that left without the mixnet.
    if (url.origin !== CONSUMER) {
      seen.escaped.push(url.href);
      return route.abort();
    }
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    try {
      await route.fulfill({ status: 200, headers: { ...HEADERS, 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }, body: readFileSync(join(work, 'dist', path)) });
    } catch {
      await route.fulfill({ status: 404, body: '' });
    }
  });
  await context.exposeBinding('__mix', (_source, message: Mixed) => carry(message));
  context.on('page', watch);
  return context;
}

function watch(page: Page): void {
  page.on('pageerror', (e) => seen.pageErrors.push(e.message.slice(0, 300)));
  page.on('console', (m) => {
    // The browser reports the refusals this test provokes on purpose.
    if (m.type() === 'error' && !/Content Security Policy|violates the following|Fetch API cannot load|Failed to fetch/i.test(m.text())) seen.consoleErrors.push(m.text().slice(0, 300));
  });
}

/* --- checks --- */

const results: Array<{ name: string; ok: boolean; ms: number; error?: string }> = [];
async function check(name: string, body: () => Promise<void>): Promise<void> {
  const started = Date.now();
  try {
    await body();
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`ok   ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    const message = String((error as Error).message).split('\n').slice(0, 12).join('\n');
    results.push({ name, ok: false, ms: Date.now() - started, error: message });
    console.log(`FAIL ${name} (${Date.now() - started} ms)\n${message}`);
  }
}

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const problems: string[] = [];

/** Screenshot, sideways overflow and automated accessibility rules for the page as it stands. */
async function inspect(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 0) problems.push(`${name}: scrolls sideways by ${overflow}px`);
  await page.evaluate(AXE);
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: Document, o: unknown) => Promise<{ violations: Array<{ id: string; impact: string; nodes: Array<{ target: string[] }> }> }> } }).axe;
    const report = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] });
    return report.violations.map((v) => `${v.id} (${v.impact}) ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`);
  });
  for (const violation of violations) problems.push(`${name}: ${violation}`);
  if ((await page.locator('h1').count()) !== 1) problems.push(`${name}: ${await page.locator('h1').count()} h1 elements`);
  // A styling slip can leave a control with its words and no body; the rules above do not notice.
  const flat = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.button')].filter((b) => !b.closest('[hidden], dialog:not([open]), details:not([open])') && b.getBoundingClientRect().height < 24).map((b) => b.textContent)
  );
  if (flat.length) problems.push(`${name}: buttons with no box: ${flat.join(', ')}`);
}

const slow = { timeout: 120_000 };
const go = (page: Page, hash: string) => page.evaluate((h) => (location.hash = h), hash);
const pill = (page: Page) => page.locator('#tunnel');

let mining = true;
const miner = (async () => {
  while (mining) {
    await stack.drain().catch(() => {});
    await sleep(700);
  }
})();

const context = await open();
const page = await context.newPage();
let backupPath = '';

try {
  await check('the home page loads with nothing sent', async () => {
    await page.goto(CONSUMER);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('It knows you belong');
    await expect(pill(page)).toHaveText('Not connected');
    expect(seen.requests).toEqual([]);
    await inspect(page, '01-home');
  });

  await check('without a card the shelf and reading room are locked and no text is in the app', async () => {
    await page.getByRole('navigation').getByRole('link', { name: 'Shelf' }).click();
    await expect(page.getByRole('heading', { name: 'You need a library card' })).toBeVisible();
    await inspect(page, '02-shelf-without-card');
    await go(page, '#/read/tide-line');
    await expect(page.locator('#reading-state')).toHaveAttribute('data-state', 'locked');
    const bundle = await page.evaluate(async () => {
      const sources = [...document.querySelectorAll('script[src]')].map((s) => (s as HTMLScriptElement).src);
      return (await Promise.all(sources.map(async (s) => (await fetch(s)).text()))).join('');
    });
    expect(bundle).not.toContain('Where to stand');
    await go(page, '#/read/nothing-here');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No such publication');
  });

  await check('a card is made through the public queue, and survives leaving the page while it is', async () => {
    await go(page, '#/join');
    await inspect(page, '03-join');
    await page.getByRole('button', { name: 'Get my library card' }).click();
    await go(page, '#/technology');
    await go(page, '#/join');
    await expect(page.locator('#card-ready')).toBeVisible(slow);
    await expect(pill(page)).toHaveText('Connected through Nym');
    await inspect(page, '04-card-ready');
  });

  await check('back and forward move between pages without reconnecting', async () => {
    await page.getByRole('link', { name: 'Go to my shelf' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The shelf');
    await page.goBack();
    await expect(page.locator('#card-ready')).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The shelf');
    await expect(pill(page)).toHaveText('Connected through Nym');
    expect(seen.setups).toBe(1);
  });

  await check('proving membership unlocks four publications', async () => {
    await inspect(page, '05-shelf-locked');
    await page.getByRole('button', { name: 'Unlock the shelf' }).click();
    await expect(page.locator('#shelf-open')).toBeVisible(slow);
    await expect(page.locator('.shelf--full li[data-state="open"]')).toHaveCount(4);
    await inspect(page, '06-shelf-open');
  });

  await check('a publication is fetched and read, and another, on one proof', async () => {
    const before = seen.requests.filter((r) => r.endsWith('/v1/verify')).length;
    await page.getByRole('link', { name: 'Reading the tide line', exact: true }).click();
    await expect(page.locator('#reading-state')).toHaveAttribute('data-state', 'authorized', slow);
    await expect(page.locator('.prose')).toContainText('Where to stand');
    await inspect(page, '07-reading');
    await page.goBack();
    await expect(page.locator('#shelf-open')).toBeVisible();
    await page.getByRole('link', { name: 'A year along one hedge', exact: true }).click();
    await expect(page.locator('#reading-state')).toHaveAttribute('data-state', 'authorized', slow);
    expect(seen.requests.filter((r) => r.endsWith('/v1/verify')).length).toBe(before);
  });

  await check('the desk verifies the slip on its own server', async () => {
    await go(page, '#/desk');
    await page.getByRole('button', { name: 'Check in at the desk' }).click();
    await expect(page.locator('#slip')).toContainText('Admitted', slow);
    await expect(page.locator('#slip .checks li')).toHaveCount(6);
    await inspect(page, '08-desk');
  });

  await check('one place is reserved on chain, read back, and a second is refused', async () => {
    await go(page, '#/events');
    await inspect(page, '09-events');
    await page.getByRole('button', { name: 'Reserve my place' }).click();
    await go(page, '#/shelf');
    await go(page, '#/events');
    await expect(page.locator('#ticket')).toBeVisible(slow);
    await expect(page.locator('#timeline li[data-state="done"]')).toHaveCount(4);
    await expect(page.locator('#ticket a.hash')).toHaveAttribute('href', /testnet\.bscscan\.com\/tx\/0x/);
    await inspect(page, '10-reserved');
    await page.getByRole('button', { name: 'Try to reserve a second place' }).click();
    await expect(page.locator('#notice-again')).toContainText('already reserved', slow);
  });

  await check('the card page shows state and saves an encrypted card', async () => {
    await go(page, '#/card');
    await expect(page.locator('#member-state')).toHaveText('Active');
    await page.getByLabel('New passphrase').fill('a long test passphrase');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download encrypted card' }).click();
    backupPath = join(work, 'card.json');
    await (await download).saveAs(backupPath);
    const file = JSON.parse(readFileSync(backupPath, 'utf8')) as Record<string, unknown>;
    expect(file.gateId).toMatch(/^0x/);
    expect(JSON.stringify(file)).not.toContain('ticketSecret');
    await inspect(page, '11-card');
  });

  await check('a reload keeps the card, stored only encrypted', async () => {
    await page.reload();
    await go(page, '#/card');
    await expect(page.locator('#member-state')).toHaveText('Active');
    const stored = await page.evaluate(() => Object.entries(window.sessionStorage));
    expect(stored.map(([key]) => key)).toEqual(['field-library.v2.member']);
    expect(Object.keys(JSON.parse(stored[0]![1]) as object).sort()).toEqual(['data', 'iv']);
  });

  await check('a card kept on the device survives closing the tab, locked by its passphrase', async () => {
    await go(page, '#/card');
    await page.getByLabel('New passphrase').fill('a long test passphrase');
    await page.getByRole('button', { name: 'Keep on this device' }).click();
    await expect(page.locator('#notice-backup')).toContainText('Kept on this device', slow);
    const kept = await page.evaluate(() => window.localStorage.getItem('field-library.card.v1')!);
    for (const secret of ['ticketSecret', 'statusToken', 'practice']) expect(kept).not.toContain(secret);
    // A new tab has no session storage: only the kept copy is left.
    const tab = await context.newPage();
    await tab.goto(`${CONSUMER}/#/join`);
    await tab.getByLabel('Its passphrase').fill('the wrong passphrase');
    await tab.getByRole('button', { name: 'Open my card' }).click();
    await expect(tab.locator('#notice-restore.notice--bad')).toBeVisible(slow);
    await inspect(tab, '11b-kept-card');
    await tab.getByLabel('Its passphrase').fill('a long test passphrase');
    await tab.getByRole('button', { name: 'Open my card' }).click();
    await expect(tab.locator('#card-ready')).toBeVisible(slow);
    await go(tab, '#/events');
    await expect(tab.locator('#ticket')).toBeVisible();
    await go(tab, '#/card');
    await tab.getByRole('button', { name: 'Remove the copy from this device' }).click();
    expect(await tab.evaluate(() => window.localStorage.getItem('field-library.card.v1'))).toBeNull();
    await tab.close();
  });

  await check('the saved card restores elsewhere, with its reservation', async () => {
    const other = await open();
    const tab = await other.newPage();
    await tab.goto(`${CONSUMER}/#/join`);
    await tab.getByLabel('Card file').setInputFiles(backupPath);
    await tab.getByLabel('Passphrase', { exact: true }).fill('the wrong passphrase');
    await tab.getByRole('button', { name: 'Unlock my card' }).click();
    await expect(tab.locator('#notice-restore.notice--bad')).toBeVisible(slow);
    await tab.getByLabel('Card file').setInputFiles(backupPath);
    await tab.getByLabel('Passphrase', { exact: true }).fill('a long test passphrase');
    await tab.getByRole('button', { name: 'Unlock my card' }).click();
    await expect(tab.locator('#card-ready')).toBeVisible(slow);
    await go(tab, '#/events');
    await expect(tab.locator('#ticket')).toBeVisible();
    await go(tab, '#/read/night-walking');
    await tab.getByRole('button', { name: 'Open this publication' }).click();
    await expect(tab.locator('#reading-state')).toHaveAttribute('data-state', 'authorized', slow);
    await other.close();
  });

  await check('a visit slip that runs out puts the text away', async () => {
    const other = await open();
    await other.clock.install();
    const tab = await other.newPage();
    await tab.goto(`${CONSUMER}/#/join`);
    await tab.getByLabel('Card file').setInputFiles(backupPath);
    await tab.getByLabel('Passphrase', { exact: true }).fill('a long test passphrase');
    await tab.getByRole('button', { name: 'Unlock my card' }).click();
    await expect(tab.locator('#card-ready')).toBeVisible(slow);
    await go(tab, '#/read/tide-line');
    await tab.getByRole('button', { name: 'Open this publication' }).click();
    await expect(tab.locator('#reading-state')).toHaveAttribute('data-state', 'authorized', slow);
    await tab.clock.fastForward('06:00');
    await expect(tab.locator('#reading-state')).toHaveAttribute('data-state', 'expired');
    await expect(tab.locator('.prose')).toHaveCount(0);
    await inspect(tab, '12-expired');
    await other.close();
  });

  await check('a stranger and a direct request are refused', async () => {
    await go(page, '#/technology');
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(pill(page)).toHaveText('Connected through Nym', slow);
    await page.getByRole('button', { name: 'Try to get in as a stranger' }).click();
    await expect(page.locator('#notice-stranger')).toContainText('Stranger refused', slow);
    const escaped = seen.escaped.length;
    await page.getByRole('button', { name: 'Try a direct request' }).click();
    await expect(page.locator('#notice-direct')).toContainText('refused by the browser', slow);
    expect(seen.escaped.length).toBe(escaped);
    await inspect(page, '13-technology');
  });

  await check('a withdrawn card is refused at the desk, the shelf and the prover', async () => {
    await go(page, '#/card');
    await page.getByRole('button', { name: 'Withdraw this practice card' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Keep it' }).click();
    await expect(page.locator('#member-state')).toHaveText('Active');
    await page.getByRole('button', { name: 'Withdraw this practice card' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Withdraw it' }).click();
    await expect(page.locator('#notice-withdraw')).toContainText('Card withdrawn', slow);
    await expect(page.locator('#notice-withdraw')).toContainText('MEMBERSHIP_CHANGED');
    await expect(page.locator('#member-state')).toHaveText('Withdrawn');
    await inspect(page, '14-withdrawn');
    await go(page, '#/read/tide-line');
    await expect(page.locator('#reading-state')).toHaveAttribute('data-state', 'revoked');
  });

  await check('with the tunnel closed nothing protected is sent', async () => {
    await go(page, '#/technology');
    await page.getByRole('button', { name: 'Disconnect and try to read' }).click();
    await expect(page.locator('#notice-disconnect')).toContainText('Refused without a tunnel', slow);
    const sent = seen.requests.length;
    await go(page, '#/desk');
    await go(page, '#/shelf');
    expect(seen.requests.length).toBe(sent);
    await expect(pill(page)).toHaveText('Disconnected');
  });

  await check('a reviewer link gets in when the public queue is full, once, and leaves the address bar', async () => {
    const issued = await stack.call<{ passes: string[] }>('POST', '/v1/issuer/demo-passes', { token: stack.adminToken, body: { count: 1, ttlHours: 1 } });
    const pass = issued.data.passes[0]!;
    const database = await stack.db();
    const fill = async () => {
      const minute = Math.floor(Date.now() / 60_000);
      for (let window = minute; window <= minute + 3; window++) {
        await database.prepare('INSERT OR REPLACE INTO rate_counters (bucket, count, expires_at) VALUES (?1, 10, ?2)').bind(`paid:demo:${window}`, (window + 2) * 60).run();
      }
    };
    await fill();

    const member = await open();
    const visitor = await member.newPage();
    await visitor.goto(`${CONSUMER}/#/join`);
    await visitor.getByRole('button', { name: 'Get my library card' }).click();
    await expect(visitor.locator('#notice-join')).toContainText('RATE_LIMITED', slow);

    const reviewer = await open();
    const tab = await reviewer.newPage();
    await tab.goto(`${CONSUMER}/#pass=${pass}`);
    await expect(tab.locator('#pass-ready')).toBeVisible();
    expect(tab.url()).toBe(`${CONSUMER}/#/join`);
    expect(await tab.evaluate(() => JSON.stringify(window.sessionStorage))).not.toContain(pass);
    await inspect(tab, '15-reviewer-pass');
    // The answer is lost on the way back: asking again must give the same card, not spend more.
    loseAnswerTo = /^POST \/v1\/demo\/sessions$/;
    await tab.getByRole('button', { name: 'Get my library card' }).click();
    await expect(tab.locator('#notice-join')).toContainText('TUNNEL_UNAVAILABLE', slow);
    await tab.getByRole('button', { name: 'Get my library card' }).click();
    await expect(tab.locator('#card-ready')).toBeVisible(slow);
    const sessions = await database.prepare('SELECT COUNT(*) AS n FROM demo_passes WHERE used_at IS NOT NULL').first<{ n: number }>();
    expect(sessions?.n).toBe(1);
    expect(seen.requests.some((r) => r.includes(pass))).toBe(false);

    const second = await reviewer.newPage();
    await second.goto(`${CONSUMER}/#pass=${pass}`);
    await second.getByRole('button', { name: 'Get my library card' }).click();
    await expect(second.locator('#notice-join')).toContainText('PASS_INVALID', slow);
    // The refused pass is put down: the page offers the public queue and nothing claims to be ready.
    await expect(second.locator('#pass-ready')).toHaveCount(0);
    await expect(second.getByRole('button', { name: 'Get my library card' })).toBeEnabled();
    await inspect(second, '16-pass-used');

    // Typed in by hand, as the whole link, on an already open page.
    await second.getByText('I have a reviewer pass').click();
    await second.getByLabel('Pass or link').fill('not a pass');
    await second.getByRole('button', { name: 'Use this pass' }).click();
    await expect(second.getByText('That does not look like a pass.')).toBeVisible();
    await second.getByLabel('Pass or link').fill(`${CONSUMER}/#pass=${pass}`);
    await second.getByRole('button', { name: 'Use this pass' }).click();
    await expect(second.locator('#pass-ready')).toBeVisible();
    await database.prepare('DELETE FROM rate_counters').run();
    await member.close();
    await reviewer.close();
  });

  await check('gateways that fail are replaced by themselves, twice, and the card is still made', async () => {
    const other = await open();
    const tab = await other.newPage();
    await tab.goto(`${CONSUMER}/#/join`);
    failSetups = 2;
    const before = seen.setups;
    await tab.getByRole('button', { name: 'Get my library card' }).click();
    await expect(tab.locator('#notice-join')).toContainText('Reloading to try another, 1 of 2', slow);
    await expect(tab.locator('#notice-join')).toContainText('Reloading to try another, 2 of 2', slow);
    await expect(tab.locator('#card-ready')).toBeVisible(slow);
    expect(seen.setups - before).toBe(3);
    failSetups = 9;
    const last = await other.newPage();
    await last.goto(`${CONSUMER}/#/technology`);
    await last.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(last.getByRole('button', { name: 'Reload to reconnect' })).toBeVisible(slow);
    await expect(last.locator('#notice-connect')).toContainText('TUNNEL_UNAVAILABLE', slow);
    expect(seen.setups - before).toBe(6);
    failSetups = 0;
    await other.close();
  });

  await check('phone and tablet layouts', async () => {
    for (const [label, width, height] of [['phone', 390, 844], ['tablet', 820, 1180]] as const) {
      const small = await open({ width, height });
      const tab = await small.newPage();
      await tab.goto(CONSUMER);
      await inspect(tab, `${label}-home`);
      await go(tab, '#/join');
      await tab.getByLabel('Card file').setInputFiles(backupPath);
      await tab.getByLabel('Passphrase', { exact: true }).fill('a long test passphrase');
      await tab.getByRole('button', { name: 'Unlock my card' }).click();
      await expect(tab.locator('#card-ready')).toBeVisible(slow);
      await inspect(tab, `${label}-join`);
      // The restored card was withdrawn earlier only if the file is stale; it shows what the chain says.
      for (const route of ['shelf', 'desk', 'events', 'card', 'technology', 'read/tide-line']) {
        await go(tab, `#/${route}`);
        await inspect(tab, `${label}-${route.replace('/', '-')}`);
      }
      await small.close();
    }
  });

  await check('dark appearance and keyboard use', async () => {
    const dark = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
    await dark.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname === '/' ? '/index.html' : url.pathname;
      await route.fulfill({ status: 200, headers: { ...HEADERS, 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }, body: readFileSync(join(work, 'dist', path)) });
    });
    const tab = await dark.newPage();
    watch(tab);
    await tab.goto(CONSUMER);
    await inspect(tab, 'dark-home');
    await go(tab, '#/join');
    await inspect(tab, 'dark-join');
    await tab.goto(CONSUMER);
    await tab.keyboard.press('Tab');
    await expect(tab.getByRole('button', { name: 'Skip to content' })).toBeFocused();
    await tab.keyboard.press('Tab');
    await expect(tab.getByRole('link', { name: 'Field Library' })).toBeFocused();
    await tab.getByRole('navigation').getByRole('link', { name: 'Events' }).press('Enter');
    await expect(tab.getByRole('heading', { level: 1 })).toBeFocused();
    await dark.close();
  });

  await check('no page errors, nothing left without the mixnet, no layout or accessibility faults', async () => {
    expect(seen.pageErrors).toEqual([]);
    expect(seen.consoleErrors).toEqual([]);
    expect(seen.escaped).toEqual([]);
    expect(problems).toEqual([]);
  });
} finally {
  mining = false;
  await miner;
  await browser.close();
  await stack.stop();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed. Screenshots in ${SHOTS}.`);
writeFileSync(join(SHOTS, 'results.json'), `${JSON.stringify({ results, problems, seen: { ...seen, requests: seen.requests.length } }, null, 2)}\n`);
process.exit(failed ? 1 : 0);
