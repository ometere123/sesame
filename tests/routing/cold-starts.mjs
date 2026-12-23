/**
 * Time from pressing Connect to a tunnel that has carried one answer, each time in a new browser
 * with nothing kept from before. The settings are the transport's own defaults, as in the
 * application. One page builds one tunnel, and a failure counts as a failure: the application would
 * reload and try again, this does not.
 *
 *   node tests/routing/cold-starts.mjs measure 15 part.json      needs a network that reaches Nym
 *   node tests/routing/cold-starts.mjs collect part-*.json       writes evidence/public/cold-starts.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { percentile } from './stats.mjs';

const HEALTH = 'https://saesame-api.delealufejoel.workers.dev/v1/health';
const [mode, ...rest] = process.argv.slice(2);

export function summary(samples) {
  const times = samples.filter((s) => s.ok).map((s) => s.ms).sort((a, b) => a - b);
  return { attempts: samples.length, connected: times.length, failed: samples.length - times.length, medianMs: percentile(times, 50), p95Ms: percentile(times, 95), fastestMs: times[0] ?? null, slowestMs: times.at(-1) ?? null };
}

if (mode === 'measure') {
  const { build } = await import('esbuild');
  const { chromium } = await import('@playwright/test');
  const entry = `import { createPrivacyTransport } from './packages/nym-transport/src/index.ts';
    const transport = createPrivacyTransport({ allowedOrigins: [${JSON.stringify(new URL(HEALTH).origin)}], probeUrl: ${JSON.stringify(HEALTH)} });
    window.ready = transport.preload();
    window.start = async () => { const at = performance.now(); try { await transport.connect(); return { ok: true, ms: Math.round(performance.now() - at) }; }
      catch (error) { return { ok: false, ms: Math.round(performance.now() - at), code: error.code ?? 'INTERNAL' }; } };`;
  const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', write: false, logLevel: 'warning', define: { global: 'globalThis' } });
  const server = http.createServer((request, response) => {
    const script = request.url === '/start.js';
    response.setHeader('content-type', script ? 'text/javascript' : 'text/html');
    response.end(script ? bundle.outputFiles[0].contents : '<!doctype html><script type="module" src="/start.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const report = { commit: process.env.GITHUB_SHA ?? null, runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null, runner: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local', browser: null, samples: [] };
  for (let i = 0; i < Number(rest[0]); i++) {
    const browser = await chromium.launch();
    report.browser = `chromium ${browser.version()}`;
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => 'start' in window);
    await page.evaluate(() => window.ready);
    const at = new Date().toISOString();
    const result = await page.evaluate(() => window.start()).catch((error) => ({ ok: false, ms: null, code: String(error.message).slice(0, 80) }));
    report.samples.push({ at, ...result });
    console.log(i + 1, JSON.stringify(result));
    await browser.close();
    // Written after each, so that a run that is cut short still counts.
    writeFileSync(rest[1], `${JSON.stringify(report)}\n`);
  }
  server.close();
} else if (mode === 'collect') {
  const parts = rest.map((file) => JSON.parse(readFileSync(file, 'utf8')));
  const samples = parts.flatMap((p) => p.samples).sort((a, b) => a.at.localeCompare(b.at));
  const [first] = parts;
  const result = {
    kind: 'saesame.cold-starts',
    startedAt: samples[0].at,
    finishedAt: samples.at(-1).at,
    commit: first.commit,
    runUrl: first.runUrl,
    runner: first.runner,
    machines: parts.length,
    browser: first.browser,
    sdk: '@nymproject/mix-fetch@3.1.2',
    settings: 'the transport’s defaults: 10 exits, 15 s each',
    method: 'A new browser each time, with the Nym code already loaded. Timed from connect to the first answer through the tunnel. A failure is counted, not repeated.',
    summary: summary(samples),
    samples
  };
  writeFileSync('evidence/public/cold-starts.json', `${JSON.stringify(result, null, 1)}\n`);
  console.log(result.summary);
}
