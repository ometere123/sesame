/**
 * examples/quickstart, built from the packed SDK as a developer would, on its own web address and
 * under the policy it ships. The Worker, chain and proofs are real; Nym is replaced by a stand-in,
 * so this is not evidence about routing.
 *
 *   pnpm test:quickstart
 */
import { chromium, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { privateKeyToAccount } from 'viem/accounts';
import { sealCredential } from '../../packages/sdk/src/index.ts';
import { card, group, people } from '../integration/support/people.ts';
import { API, APP, startStack } from '../integration/support/stack.ts';
import { checks, STAND_IN } from './support/web.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const SITE = 'https://members.harbour.example';
const RPC = 'https://rpc.saesame.test';
const PASS = 'harbour lights';
const work = mkdtempSync(join(tmpdir(), 'saesame-quickstart-'));
const app = join(work, 'app');
const run = (command: string, args: string[], cwd: string, env = {}) => execFileSync(command, args, { cwd, stdio: 'pipe', env: { ...process.env, ...env } });

const stack = await startStack(8968);
cpSync(join(root, 'examples/quickstart'), app, { recursive: true, filter: (path) => !/node_modules|dist|artifacts$/.test(path) });
run('pnpm', ['--filter', '@saesame/sdk', 'pack', '--pack-destination', work], root);
run('npm', ['install', '--no-audit', '--no-fund', '--save-exact', join(work, readdirSync(work).find((f) => f.endsWith('.tgz'))!)], app);
const build = (outDir: string, env = {}) => {
  run('node', ['copy-artifacts.mjs'], app);
  run('npx', ['tsc'], app);
  run('npx', ['vite', 'build', '--outDir', outDir], app, env);
};
build('../shipped');
// Again with this test's service and the stand-in for Nym.
for (const file of ['mix-fetch.js', 'mix-tunnel.js'] as const) writeFileSync(join(app, file), STAND_IN[file]);
writeFileSync(join(app, 'vite.config.ts'), `import { defineConfig } from 'vite';
export default defineConfig({ define: { global: 'globalThis' }, resolve: { alias: { '@nymproject/mix-fetch': '${join(app, 'mix-fetch.js')}', '@nymproject/mix-tunnel': '${join(app, 'mix-tunnel.js')}' } }, build: { target: 'es2023', chunkSizeWarningLimit: 24000, assetsInlineLimit: 0 } });`);
build('../tested', {
  VITE_SAESAME_API: API, VITE_SAESAME_RPC: RPC, VITE_SAESAME_ISSUER: privateKeyToAccount(stack.issuerKey).address,
  VITE_SAESAME_REGISTRY: stack.chain.registry, VITE_SAESAME_ACTION_GATE: stack.chain.actionGate
});

const who = people(stack);
const owner = await who.organiser();
const ada = await who.organiser((await owner.createOrganiser('Ada', { groups: 3, publicationsPerDay: 20, claims: 100 })).key);
const member = card();
const escaped: string[] = [];
const faults: string[] = [];
const browser = await chromium.launch();
const { check, results } = checks(browser);

const shipped = JSON.parse(readFileSync(join(app, 'vercel.json'), 'utf8')) as { headers: Array<{ headers: Array<{ key: string; value: string }> }> };
const HEADERS = Object.fromEntries(shipped.headers[0]!.headers.map((h) => [h.key.toLowerCase(), h.value]));
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const context = await browser.newContext();
await context.route('**/*', async (route) => {
  const url = new URL(route.request().url());
  if (url.origin !== SITE) {
    escaped.push(url.href);
    return route.abort();
  }
  if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
  const path = url.pathname === '/' ? '/index.html' : url.pathname;
  return route.fulfill({ headers: { ...HEADERS, 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }, body: readFileSync(join(work, 'tested', path)) });
});
await context.exposeBinding('__mix', async (_source, m: { kind: string; url: string; method: string; headers: Record<string, string>; body?: string }) => {
  if (m.kind !== 'fetch') return { status: 200, headers: {}, body: '' };
  const url = new URL(m.url);
  if (url.origin !== API && url.origin !== RPC) {
    escaped.push(m.url);
    return { error: 'unknown destination' };
  }
  const answer = url.origin === API
    ? ((await stack.mf.dispatchFetch(m.url, { method: m.method, headers: m.headers, ...(m.body ? { body: m.body } : {}) })) as unknown as Response)
    : await fetch(stack.chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: m.body! });
  return { status: answer.status, headers: { 'content-type': 'application/json' }, body: await answer.text() };
});
const page = await context.newPage();
page.on('pageerror', (e) => faults.push(e.message));
page.on('console', (m) => void (m.type() === 'error' && faults.push(m.text())));
const status = page.getByRole('status');
const slow = { timeout: 60_000 };

try {
  const backup = JSON.stringify(await sealCredential(member.secret, PASS));
  const enter = async (gateId: string) => {
    await page.goto(SITE);
    await page.getByLabel('Group address').fill(gateId);
    await page.getByLabel('Your card').setInputFiles({ name: 'card.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    await page.getByLabel('Its passphrase').fill(PASS);
    await page.getByRole('button', { name: 'Show I’m a member' }).click();
  };

  await check('the example builds as published, with nothing of the service in its policy', async () => {
    expect(readdirSync(join(work, 'shipped'))).toContain('index.html');
    expect(HEADERS['content-security-policy']).not.toMatch(/workers\.dev|publicnode/);
  });

  await check('a site nobody asked for is refused, and says what to do', async () => {
    const { gateId } = await ada.createGate(group('without-site', { members: [member.commitment] }));
    await stack.drain();
    await enter(gateId);
    await expect(status).toContainText('This web site is not allowed for that group', slow);
  });

  await check('after the owner approved it, a member reads the content on the organiser’s own site', async () => {
    const { id } = await ada.requestWebsite(SITE);
    await owner.decideWebsite(id, 'approved');
    const { gateId } = await ada.createGate(group('harbour', { audiences: [APP, SITE], resources: [{ id: 'note', title: 'Tide table', audiences: [APP, SITE], body: '<b>High water</b> at six.' }], members: [member.commitment] }));
    await stack.drain();
    await enter(gateId);
    await expect(status).toContainText('You are in', slow);
    await expect(page.getByRole('heading', { name: 'Tide table' })).toBeVisible(slow);
    // Shown as text, not as markup.
    await expect(page.locator('article p')).toHaveText('<b>High water</b> at six.');
  });

  await check('nothing left without the mixnet and the page is clean', async () => {
    expect(escaped).toEqual([]);
    expect(faults).toEqual([]);
  });
} finally {
  await browser.close();
  await stack.stop();
  rmSync(work, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
