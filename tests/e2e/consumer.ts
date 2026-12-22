/**
 * The separately hosted consumer application, on its own origin, over the real Nym mixnet.
 *
 *   E2E_CONSUMER=https://saesame-consumer.vercel.app tsx tests/e2e/consumer.ts
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

const base = process.env.E2E_CONSUMER ?? 'https://saesame-consumer.vercel.app';
const PROTECTED = ['https://saesame-api.delealufejoel.workers.dev', 'https://bsc-testnet-rpc.publicnode.com'];
const SHOTS = 'evidence/private/e2e';

mkdirSync(SHOTS, { recursive: true });
mkdirSync('evidence/public', { recursive: true });

const report = {
  kind: 'saesame.e2e.consumer',
  base,
  runner: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local',
  commit: process.env.GITHUB_SHA ?? null,
  runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
  startedAt: new Date().toISOString(),
  finishedAt: '',
  status: 'failed',
  error: null as string | null,
  steps: [] as Array<{ name: string; ok: boolean; ms: number }>,
  /** Tunnels built before one carried traffic. A visitor reloads; so does this. */
  tunnelAttempts: 1,
  trace: [] as string[],
  wire: { responsesFromProtectedOrigins: 0, websockets: [] as string[], pageErrors: [] as string[] }
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
context.on('response', (r) => {
  if (PROTECTED.includes(new URL(r.url()).origin)) report.wire.responsesFromProtectedOrigins += 1;
});
page.on('websocket', (w) => {
  const origin = new URL(w.url()).origin;
  if (!report.wire.websockets.includes(origin)) report.wire.websockets.push(origin);
});
page.on('pageerror', (e) => report.wire.pageErrors.push(e.message.slice(0, 300)));

const see = (text: string | RegExp, timeout = 60_000) => page.getByText(text).first().waitFor({ state: 'visible', timeout });

async function step(name: string, work: () => Promise<void>): Promise<void> {
  const started = Date.now();
  let ok = false;
  try {
    await work();
    ok = true;
  } finally {
    report.steps.push({ name, ok, ms: Date.now() - started });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} (${Date.now() - started} ms)`);
    await page.screenshot({ path: `${SHOTS}/consumer-${report.steps.length}.png`, fullPage: true }).catch(() => {});
  }
}

try {
  await step('open the host application', async () => {
    await page.goto(base, { waitUntil: 'networkidle' });
  });
  await step('a direct request is refused', async () => {
    await page.click('#direct');
    await see('Direct request refused by the browser');
  });
  await step('build nym tunnel', async () => {
    const dead = page.locator('#tunnel[data-tone="bad"]');
    for (;;) {
      await page.click('#connect');
      await page.getByText('Nym tunnel ready').or(dead).first().waitFor({ state: 'visible', timeout: 180_000 });
      if (!(await dead.isVisible())) return;
      if (report.tunnelAttempts >= 3) throw new Error(await dead.innerText());
      report.tunnelAttempts += 1;
      await page.reload({ waitUntil: 'networkidle' });
    }
  });
  await step('prove membership and read protected content', async () => {
    await page.click('#demo');
    await page.click('#open');
    // Stop on the application's own error too, so a refused request is reported at once.
    const refused = page.locator('#status[data-tone="bad"]');
    await page.getByText('Access granted for five minutes').or(refused).first().waitFor({ state: 'visible', timeout: 420_000 });
    if (await refused.isVisible()) throw new Error(await refused.innerText());
    await see('zero-knowledge membership proof', 1_000);
  });
  await step('without a tunnel the content is refused', async () => {
    await page.click('#disconnect');
    await see('Refused without a tunnel', 60_000);
  });
  report.trace = await page.locator('#steps li').allInnerTexts();
  report.status = report.wire.responsesFromProtectedOrigins === 0 && report.wire.pageErrors.length === 0 ? 'passed' : 'failed';
} catch (error) {
  report.error = String((error as Error).message).slice(0, 600);
  report.trace = await page.locator('#steps li').allInnerTexts().catch(() => []);
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync('evidence/public/e2e-consumer.json', `${JSON.stringify(report, null, 2)}\n`);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=e2e-consumer::${JSON.stringify(report).replaceAll('%', '%25')}`);
  else console.log(JSON.stringify(report, null, 2));
  await browser.close();
  process.exit(report.status === 'passed' ? 0 : 1);
}
