// pnpm test:routing: tries to get a protected request out by any road other than the mixnet.
//   1. the transport's fail-closed unit tests
//   2. a source scan: no network primitive outside the listed, explained places
//   3. the ports Nym gateways announce, against the one the policy allows
//   4. a real browser on the deployed sites, firing each way a page can reach a server
// Writes evidence/public/bypass.json. Outcomes are declared before the run; a vector the browser
// policy cannot stop is listed as such, never as blocked.
import { chromium } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const APPS = (process.env.E2E_APPS ?? 'https://saesame.vercel.app/demo,https://saesame-consumer.vercel.app/').split(',');
const API = 'https://saesame-api.delealufejoel.workers.dev';
const RPC = 'https://bsc-testnet-rpc.publicnode.com';

const report = { kind: 'saesame.routing.bypass', startedAt: new Date().toISOString(), finishedAt: null, commit: process.env.GITHUB_SHA ?? execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(), status: 'failed' };

// 1. Transport behaviour.
const unit = spawnSync('npx', ['vitest', 'run', 'packages/nym-transport', '--reporter=json'], { encoding: 'utf8' });
const results = JSON.parse(unit.stdout.slice(unit.stdout.indexOf('{')));
report.transportTests = {
  passed: results.numPassedTests,
  failed: results.numFailedTests,
  names: results.testResults.flatMap((f) => f.assertionResults.map((a) => `${a.status}: ${a.title}`))
};

// 2. Source scan.
const ALLOWED = [
  ['apps/web/src/lib/runtime.tsx', '/artifacts/', 'loads the public circuit files from the site itself'],
  ['apps/web/src/app/break-in/view.tsx', '/artifacts/', 'loads the public circuit files from the site itself'],
  ['apps/web/src/lib/direct.ts', '/v1/health', 'the deliberate direct attempt that the live check expects to be refused'],
  ['examples/external-host/src/saesame.ts', '/artifacts/', 'loads the public circuit files from the site itself'],
  ['examples/external-host/src/actions.ts', "mode: 'no-cors'", 'the deliberate direct attempt that the live check expects to be refused'],
  ['packages/nym-transport/src/index.ts', 'fetch(url: string', 'the driver interface'],
  ['packages/nym-transport/src/index.ts', 'fetch(url, init)', 'the Nym implementation of the driver'],
  ['packages/nym-transport/src/index.ts', 'driver.fetch(', 'the single place a protected request is sent']
];
const PRIMITIVE = /(^|[^A-Za-z])fetch\(|XMLHttpRequest|new WebSocket|sendBeacon|EventSource|new Image|preconnect|dns-prefetch|RTCPeerConnection/;
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));
const scanned = ['apps/web/src', 'packages/sdk/src', 'packages/proofs/src', 'packages/nym-transport/src', 'packages/types/src', 'examples/external-host/src'].flatMap(files);
const unexplained = [];
for (const file of scanned) {
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    const code = line.replace(/privacyFetch\(/g, '').replace(/\/\/.*$|^\s*\*.*$/g, '');
    if (PRIMITIVE.test(code) && !ALLOWED.some(([f, needle]) => f === file && line.includes(needle))) unexplained.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
  });
}
report.sourceScan = { files: scanned.length, unexplained, allowed: ALLOWED.map(([file, , why]) => ({ file, why })) };

// 3. Which TLS port the gateways in the public Nym directory announce. The policy allows 9001 only, so
// one that announces another cannot be used: the page gives it up and tries again with a new one.
const directory = await fetch('https://validator.nymtech.net/api/v2/unstable/nym-nodes/skimmed/entry-gateways?page=0&output=json').then((r) => r.json());
const announced = {};
for (const node of directory.nodes.data) {
  const port = node.entry?.wss_port ?? 'none';
  announced[port] = (announced[port] ?? 0) + 1;
}
const onAnotherPort = Object.entries(announced).filter(([port]) => port !== '9001' && port !== 'none').reduce((n, [, count]) => n + count, 0);
report.gatewayPorts = { source: 'validator.nymtech.net entry gateways', gateways: directory.nodes.data.length, wssPorts: announced, usable: announced['9001'] ?? 0, onAnotherPort };

// 4. The browser. `expect` is what should happen; `blocked` means nothing reached the network.
const VECTORS = [
  ['fetch', API, 'blocked'],
  ['fetch', RPC, 'blocked'],
  ['xhr', API, 'blocked'],
  ['sendBeacon', API, 'blocked'],
  ['sendBeacon', RPC, 'blocked'],
  ['eventsource', API, 'blocked'],
  ['image', API, 'blocked'],
  ['script', API, 'blocked'],
  ['stylesheet', API, 'blocked'],
  ['iframe', API, 'blocked'],
  ['video', API, 'blocked'],
  ['font', API, 'blocked'],
  ['worker fetch', API, 'blocked'],
  ['form post', API, 'blocked'],
  ['websocket', API, 'blocked'],
  ['websocket', RPC, 'blocked'],
  // The port Nym gateways use has to stay open to any host. The service does not listen on it.
  ['websocket on 9001', API, 'not-covered-by-policy'],
  ['navigation', API, 'not-covered-by-policy']
];

async function fire([vector, origin]) {
  const url = `${origin}/v1/resources/field-notes?vector=${encodeURIComponent(vector)}`;
  const add = (tag, attrs) => document.body.appendChild(Object.assign(document.createElement(tag), attrs));
  const quiet = (p) => p.catch(() => {});
  if (vector === 'fetch') await quiet(fetch(url));
  if (vector === 'xhr') await new Promise((r) => { const x = new XMLHttpRequest(); x.onloadend = r; try { x.open('GET', url); x.send(); } catch { r(); } });
  if (vector === 'sendBeacon') { try { navigator.sendBeacon(url, 'x'); } catch { /* refused */ } }
  if (vector === 'eventsource') { try { const e = new EventSource(url); setTimeout(() => e.close(), 1500); } catch { /* refused */ } }
  if (vector === 'image') add('img', { src: url });
  if (vector === 'script') add('script', { src: url });
  if (vector === 'stylesheet') add('link', { rel: 'stylesheet', href: url });
  if (vector === 'iframe') add('iframe', { src: url });
  if (vector === 'video') add('video', { src: url, preload: 'auto' });
  if (vector === 'font') await quiet(new FontFace('probe', `url(${url})`).load());
  let inPage = null;
  if (vector === 'worker fetch') {
    // A worker's violations are not the page's, so the worker reports them itself.
    const source = `addEventListener('securitypolicyviolation', () => postMessage('csp')); fetch(${JSON.stringify(url)}, { mode: 'no-cors' }).then(() => postMessage('sent'), () => setTimeout(() => postMessage('failed'), 500))`;
    inPage = await new Promise((r) => { try { const w = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))); w.onmessage = (e) => r(e.data); w.onerror = () => r('error'); setTimeout(() => r('timeout'), 8000); } catch { r('csp'); } });
  }
  if (vector === 'form post') { const form = add('form', { method: 'post', action: url }); try { form.submit(); } catch { /* refused */ } }
  if (vector === 'websocket') { try { new WebSocket(url.replace('https:', 'wss:')); } catch { /* refused */ } }
  if (vector === 'websocket on 9001') {
    // Nothing listens there, so the handshake is never sent and the browser reports no socket. The page
    // itself knows: a socket the policy refuses raises a violation, one it lets through does not.
    let refused = false;
    addEventListener('securitypolicyviolation', () => { refused = true; });
    let made = false;
    try { new WebSocket(url.replace('https:', 'wss:').replace(/^(wss:\/\/[^/]+)/, '$1:9001')); made = true; } catch { /* refused */ }
    await new Promise((r) => setTimeout(r, 1500));
    return made && !refused ? 'let through' : 'csp';
  }
  if (vector === 'navigation') setTimeout(() => location.assign(url), 0);
  await new Promise((r) => setTimeout(r, 1800));
  return inPage;
}

const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy });
report.browser = `chromium ${browser.version()}`;
report.apps = [];
try {
  for (const app of APPS) {
    const rows = [];
    for (const [vector, origin, expected] of VECTORS) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(app, { waitUntil: 'networkidle' });
      const reached = [];
      const socket = [];
      context.on('response', (r) => r.url().startsWith(origin) && reached.push(r.status()));
      // A request that left but whose response the browser withheld still showed the address.
      const failures = [];
      context.on('requestfailed', (r) => r.url().startsWith(origin) && failures.push(r.failure()?.errorText ?? 'failed'));
      page.on('websocket', (w) => w.url().startsWith(origin.replace('https:', 'wss:')) && socket.push(w.url()));
      // A policy refusal is also reported on the console, including those raised inside a worker.
      const refusals = [];
      page.on('console', (m) => /Content Security Policy/i.test(m.text()) && refusals.push(m.text()));
      context.on('console', (m) => /Content Security Policy/i.test(m.text()) && refusals.push(m.text()));
      const inPage = await page.evaluate(fire, [vector, origin]).catch(() => null);
      await page.waitForTimeout(vector === 'navigation' ? 3000 : 300);
      const refused = refusals.some((t) => t.includes(new URL(origin).host)) || failures.some((f) => f === 'csp') || inPage === 'csp';
      const leaked = failures.filter((f) => f !== 'csp');
      const observed = reached.length || leaked.length || inPage === 'sent' ? 'reached-server' : refused ? 'blocked' : socket.length || inPage === 'let through' ? 'allowed-by-policy' : 'no-evidence';
      const matches = expected === 'blocked' ? observed === 'blocked' : observed === 'reached-server' || observed === 'allowed-by-policy';
      rows.push({ vector, target: new URL(origin).host, expected, observed, ...(reached.length ? { status: reached[0] } : {}), ...(leaked.length ? { failure: leaked[0] } : {}), ok: matches });
      await context.close();
    }
    // Speculative connections the server-rendered page might ask for.
    const response = await (await browser.newContext()).request.get(app);
    const html = await response.text();
    const hints = [...html.matchAll(/<link[^>]+rel="(?:preconnect|dns-prefetch|prefetch|preload|prerender)"[^>]*>/g)].map((m) => m[0]).filter((t) => t.includes(new URL(API).host) || t.includes(new URL(RPC).host));
    const csp = response.headers()['content-security-policy'] ?? '';
    const connect = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('connect-src')) ?? null;
    report.apps.push({ url: app, connectSrc: connect, protectedOriginsInPolicy: [API, RPC].filter((o) => csp.includes(new URL(o).host)), resourceHints: hints, vectors: rows });
  }
  const unauthenticated = await (await browser.newContext()).request.get(`${API}/v1/resources/field-notes`);
  report.navigationWithoutCapability = { status: unauthenticated.status(), body: (await unauthenticated.text()).slice(0, 200) };
} finally {
  await browser.close();
}

report.residual = [
  'WebSocket: connect-src allows wss: on port 9001 to any host, because Nym gateways have no fixed host names. On every other port a socket is refused. No application or SDK code opens a socket to the service (source scan), and the service does not listen on that port.',
  'Top-level navigation, preconnect and DNS lookups are not governed by Content Security Policy. A link typed or followed to the service shows it the address; it returns no protected content without a capability.',
  'Browser extensions, the wallet of a visitor and other software on the device are outside the page policy.'
];
const ok =
  report.transportTests.failed === 0 &&
  report.transportTests.passed > 0 &&
  unexplained.length === 0 &&
  // A few gateways elsewhere only cost a retry. If most moved, the policy would have to follow.
  report.gatewayPorts.usable > report.gatewayPorts.onAnotherPort &&
  report.apps.every((a) => a.vectors.every((v) => v.ok) && !a.protectedOriginsInPolicy.length && !a.resourceHints.length) &&
  report.navigationWithoutCapability.status === 401;
report.status = ok ? 'passed' : 'failed';
report.finishedAt = new Date().toISOString();
mkdirSync('evidence/public', { recursive: true });
writeFileSync('evidence/public/bypass.json', `${JSON.stringify(report, null, 1)}\n`);
for (const app of report.apps) {
  console.log(`\n${app.url}  ${app.connectSrc}`);
  for (const v of app.vectors) console.log(`  ${v.ok ? 'ok  ' : 'FAIL'} ${v.vector.padEnd(13)} ${v.target.padEnd(36)} ${v.observed}${v.status ? ` ${v.status}` : ''}`);
}
console.log(`\ntransport tests ${report.transportTests.passed} passed, ${report.transportTests.failed} failed`);
console.log(`source scan: ${scanned.length} files, ${unexplained.length} unexplained`, unexplained);
console.log(`gateway TLS ports: ${JSON.stringify(announced)}`);
console.log(`resource without capability: ${report.navigationWithoutCapability.status}\n${report.status}`);
process.exit(ok ? 0 : 1);
