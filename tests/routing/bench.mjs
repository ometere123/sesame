// Direct versus Nym, flow by flow, with identical requests from the same browser build on the same
// machine. Writes every sample and the summary to evidence/public/routing-benchmark.json. Raw IP
// addresses are never written.
import { build } from 'esbuild';
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { summarise } from './stats.mjs';

const trials = Number(process.env.BENCH_TRIALS ?? 30);
const report = {
  kind: 'saesame.routing.benchmark',
  startedAt: new Date().toISOString(),
  finishedAt: null,
  runner: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local',
  commit: process.env.GITHUB_SHA ?? null,
  runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
  sdk: '@nymproject/mix-fetch@3.1.2',
  method: 'One Chromium page per route. Each trial calls the SDK once per route, alternating which goes first: chain read (F1), policy and challenge (F2), group download (F3), proof verification (F4), protected content (F5), redemption status (F6). Times run from send to the last response byte. The baseline page runs with web security off so it can read responses the service withholds from browsers; it is a test harness, not the application.',
  trials,
  status: 'failed'
};

const bundle = await build({ entryPoints: ['tests/routing/bench/entry.ts'], bundle: true, format: 'esm', write: false, logLevel: 'warning', define: { global: 'globalThis' } });
const script = bundle.outputFiles[0].contents;
const server = http
  .createServer((request, response) => {
    const path = new URL(request.url, 'http://x').pathname;
    if (path === '/bench.js') {
      response.setHeader('content-type', 'text/javascript');
      return response.end(script);
    }
    if (path.startsWith('/artifacts/semaphore-10.')) {
      response.setHeader('content-type', 'application/octet-stream');
      return response.end(readFileSync(`apps/web/public/artifacts/${path.split('/').pop()}`));
    }
    response.setHeader('content-type', 'text/html');
    response.end('<!doctype html><script type="module" src="/bench.js"></script>');
  })
  .listen(0);

const browsers = {
  nym: await chromium.launch(),
  direct: await chromium.launch({ args: ['--disable-web-security'] })
};
report.browser = `chromium ${browsers.nym.version()}`;
const pages = {};
const call = (route, name, argument) => pages[route].evaluate(([n, a]) => window.bench[n](a), [name, argument]);
const mask = (ip) => (typeof ip === 'string' ? ip.replace(/^(\d+)\.(\d+)\..*$/, '$1.x.x.x').replace(/^([0-9a-f]+):.*$/i, '$1::x') : null);

/** Is the exit address one that the Nym network itself lists for a node? */
async function isListedNymNode(ip) {
  for (let page = 0; page < 20; page++) {
    const response = await fetch(`https://validator.nymtech.net/api/v1/nym-nodes/described?page=${page}&per_page=200`);
    if (!response.ok) return null;
    const { data } = await response.json();
    if (!data?.length) return false;
    if (data.some((node) => node.description?.host_information?.ip_address?.includes(ip))) return true;
  }
  return false;
}

async function open(route) {
  await pages[route]?.context().close();
  pages[route] = await (await browsers[route].newContext()).newPage();
  await pages[route].goto(`http://127.0.0.1:${server.address().port}/?route=${route}`);
  await pages[route].waitForFunction(() => window.bench, null, { timeout: 60_000 });
}

/**
 * A tunnel is sometimes built through a gateway that then carries nothing. Setup gets three tunnels,
 * each in a new page, and every one that failed is reported. Trials are never retried.
 */
async function setUp() {
  report.setupFailures = [];
  for (let attempt = 1; ; attempt++) {
    try {
      await open('nym');
      report.coldTunnelSetupMs = Math.round(await call('nym', 'connect'));
      const mixIp = await call('nym', 'sourceIp');
      const directIp = await call('direct', 'sourceIp');
      return { mixIp, directIp, fixture: await call('nym', 'fixture') };
    } catch (error) {
      report.setupFailures.push({ attempt, error: String(error.message ?? error).split('\n')[0].slice(0, 200) });
      if (attempt === 3) throw error;
    }
  }
}

try {
  await open('direct');
  await call('direct', 'connect');
  const { mixIp, directIp, fixture } = await setUp();
  report.sourceIp = {
    nym: mask(mixIp),
    direct: mask(directIp),
    differ: mixIp !== directIp,
    exitListedAsNymNode: await isListedNymNode(mixIp).catch(() => null)
  };
  report.gateId = fixture.gateId;

  const samples = [];
  const proofs = [];
  const failures = [];
  for (let trial = 0; trial < trials; trial++) {
    for (const route of trial % 2 ? ['direct', 'nym'] : ['nym', 'direct']) {
      const result = await call(route, 'trial', fixture);
      samples.push(...result.samples.map((s) => ({ ...s, ms: Math.round(s.ms), route, trial })));
      if (result.error) failures.push({ route, trial, error: result.error });
      else proofs.push(Math.round(result.proofMs));
    }
    console.log(`trial ${trial + 1}/${trials}`);
  }
  report.localProofMs = { samples: proofs.length, median: [...proofs].sort((a, b) => a - b)[Math.floor(proofs.length / 2)] ?? null };
  report.failures = failures;
  report.samples = samples;
  report.summary = summarise(samples);
  const measured = report.summary.filter((s) => s.route === 'nym' && ['F1', 'F4', 'F5'].includes(s.flow) && s.ok >= Math.ceil(trials * 0.95));
  report.status = measured.length >= 3 && report.sourceIp.differ ? 'passed' : 'failed';
} catch (error) {
  report.error = String(error.message ?? error).slice(0, 600);
} finally {
  report.finishedAt = new Date().toISOString();
  mkdirSync('evidence/public', { recursive: true });
  writeFileSync('evidence/public/routing-benchmark.json', `${JSON.stringify(report, null, 1)}\n`);
  const { samples: _raw, ...short } = report;
  console.log(JSON.stringify(short, null, 2));
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=routing-benchmark::${JSON.stringify(short).replaceAll('%', '%25')}`);
  await Promise.all(Object.values(browsers).map((b) => b.close()));
  server.close();
  process.exit(report.status === 'passed' ? 0 : 1);
}
