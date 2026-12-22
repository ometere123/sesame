// Phase 0 live probe: real Nym tunnel, real BSC testnet, real Chromium.
// Writes redacted JSON to evidence/public/preflight-nym.json. Raw client and exit
// IPs are never written: only masked forms and whether they differ.
import { build } from 'esbuild';
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';

const samples = Number(process.env.PROBE_SAMPLES ?? 5);
const mask = (ip) => (typeof ip === 'string' ? ip.replace(/^(\d+)\.(\d+)\..*$/, '$1.x.x.x').replace(/^([0-9a-f]+):.*$/i, '$1::x') : null);

// What a destination learns from the request itself. Only these values are kept; of the rest, the names.
const IDENTIFYING = ['user-agent', 'origin', 'referer', 'accept-language', 'cookie'];
const received = (r) => {
  if (!r.ok) return { error: r.error };
  const headers = Object.entries(r.value).map(([name, value]) => [name.toLowerCase(), value]);
  return {
    names: headers.map(([name]) => name).filter((name) => !name.startsWith('x-amzn')).sort(),
    identifying: Object.fromEntries(headers.filter(([name]) => IDENTIFYING.includes(name)))
  };
};

const bundle = await build({
  entryPoints: ['tests/routing/probe/entry.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  nodePaths: ['packages/nym-transport/node_modules'],
  logLevel: 'warning'
});
const script = bundle.outputFiles[0].contents;
const server = http
  .createServer((request, response) => {
    if (request.url === '/probe.js') {
      response.setHeader('content-type', 'text/javascript');
      return response.end(script);
    }
    response.setHeader('content-type', 'text/html');
    response.end('<!doctype html><script type="module" src="/probe.js"></script>');
  })
  .listen(0);

const browser = await chromium.launch();
// A marker identity, so the headers received show whether a visitor's own browser is passed on.
const MARKER = 'SaesameProbeMarker/1.0';
const page = await browser.newPage({ userAgent: MARKER, locale: 'fr-FR' });
const wire = [];
let phase = 'load';
page.on('request', (r) => wire.push({ phase, kind: 'http', origin: new URL(r.url()).origin }));
page.on('websocket', (w) => wire.push({ phase, kind: 'websocket', origin: new URL(w.url()).origin }));

const report = {
  kind: 'saesame.preflight.nym',
  startedAt: new Date().toISOString(),
  runner: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local',
  commit: process.env.GITHUB_SHA ?? null,
  runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
  browser: `chromium ${browser.version()}`,
  sdk: '@nymproject/mix-fetch@3.1.2',
  status: 'failed'
};

const call = (name, ...args) =>
  page.evaluate(([n, a]) => window.probe[n](...a), [name, args]);

try {
  // A gateway can come up and then carry nothing. A visitor reloads and tries another, and so does
  // this: the tunnel cannot be rebuilt within one page. Every attempt is recorded.
  let connected;
  report.tunnelAttempts = [];
  for (let attempt = 1; attempt <= 3 && !connected?.ok; attempt++) {
    phase = 'load';
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.probe, null, { timeout: 60_000 });

    phase = 'blocked-before-connect';
    report.blockedBeforeConnect = await call('blockedBeforeConnect');

    phase = 'connect';
    connected = await call('connect');
    report.tunnelAttempts.push({ ok: connected.ok, ms: Math.round(connected.ms), error: connected.error });
  }
  report.coldTunnelSetup = report.tunnelAttempts.at(-1);
  if (!connected.ok) throw new Error(`tunnel setup failed: ${connected.error}`);

  phase = 'mix';
  const mix = [];
  for (const method of ['eth_chainId', 'eth_call']) {
    for (let i = 0; i < samples; i++) {
      const r = await call('mix', method);
      mix.push({ method, ms: Math.round(r.ms), ok: r.ok && !!r.value?.result, result: r.value?.result, error: r.error });
    }
  }
  report.mix = mix;
  const mixIp = await call('mixIp');
  const mixHeaders = await call('mixHeaders');

  phase = 'direct-baseline';
  const direct = [];
  for (const method of ['eth_chainId', 'eth_call']) {
    for (let i = 0; i < samples; i++) {
      const r = await call('direct', method);
      direct.push({ method, ms: Math.round(r.ms), ok: r.ok && !!r.value?.result, result: r.value?.result, error: r.error });
    }
  }
  report.direct = direct;
  const directIp = await call('directIp');
  // Recorded for the report; an unreachable mirror does not fail the probe.
  report.headersReceived = { browserSentAs: { userAgent: MARKER, locale: 'fr-FR' }, mix: received(mixHeaders), direct: received(await call('directHeaders')) };
  report.sourceIp = {
    mix: mask(mixIp.value),
    direct: mask(directIp.value),
    differ: mixIp.ok && directIp.ok ? mixIp.value !== directIp.value : null,
    errors: [mixIp.error, directIp.error].filter(Boolean)
  };

  phase = 'disconnected';
  await call('disconnect');
  report.afterDisconnect = await call('mix', 'eth_chainId');

  const protectedOrigins = ['https://bsc-testnet-rpc.publicnode.com', 'https://api.ipify.org', 'https://httpbin.org'];
  report.wire = {
    // Any browser request to a protected origin outside the baseline is a leak.
    directRequestsToProtectedOriginsOutsideBaseline: wire.filter((w) => w.phase !== 'direct-baseline' && protectedOrigins.includes(w.origin)).length,
    originsByPhase: Object.fromEntries(
      [...new Set(wire.map((w) => w.phase))].map((p) => [p, [...new Set(wire.filter((w) => w.phase === p && !w.origin.startsWith('http://127.0.0.1') && w.origin !== 'null').map((w) => `${w.kind} ${w.origin}`))]])
    )
  };

  const good =
    report.blockedBeforeConnect.ok === false &&
    mix.every((m) => m.ok) &&
    mix.filter((m) => m.method === 'eth_chainId').every((m) => m.result === '0x61') &&
    report.sourceIp.differ === true &&
    report.afterDisconnect.ok === false &&
    report.wire.directRequestsToProtectedOriginsOutsideBaseline === 0;
  report.status = good ? 'passed' : 'failed';
} catch (error) {
  report.error = String(error.message ?? error).slice(0, 500);
} finally {
  report.finishedAt = new Date().toISOString();
  await mkdir('evidence/public', { recursive: true });
  await writeFile('evidence/public/preflight-nym.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=preflight-nym::${JSON.stringify(report).replaceAll('%', '%25')}`);
  await browser.close();
  server.close();
  process.exit(report.status === 'passed' ? 0 : 1);
}
