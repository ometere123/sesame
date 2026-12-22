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
  ticketTx: null as string | null,
  retries: [] as string[],
  wire: { responsesFromProtectedOrigins: 0, websockets: [] as string[], answeredDirectly: [] as string[], pageErrors: [] as string[] }
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
context.on('response', (r) => {
  const url = new URL(r.url());
  // This application's own server is protected too; anything answered directly is recorded by name.
  if (PROTECTED.includes(url.origin) || (url.origin === new URL(base).origin && url.pathname.startsWith('/api/'))) {
    report.wire.responsesFromProtectedOrigins += 1;
    report.wire.answeredDirectly.push(`${url.origin}${url.pathname}`);
  }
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

/** Waits for an output to report success, and stops at once on the application's own error. */
async function passed(output: string, text: string | RegExp, timeout = 60_000): Promise<void> {
  const node = page.locator(`#${output}`);
  const failed = page.locator(`#${output}[data-tone="bad"]`);
  await node.filter({ hasText: text }).or(failed).first().waitFor({ state: 'visible', timeout });
  if (await failed.isVisible()) throw new Error(await failed.innerText());
}
const press = async (id: string) => {
  await page.click(`#${id}`, { timeout: 60_000 });
};
/**
 * Presses a button and waits for its success. A request the mixnet dropped is tried again, as the
 * page asks the visitor to do; every such retry is recorded. Any other failure ends the run.
 */
async function act(id: string, output: string, text: string, timeout = 60_000): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    await press(id);
    try {
      return await passed(output, text, timeout);
    } catch (error) {
      const message = String((error as Error).message);
      if (attempt >= 3 || !message.startsWith('TUNNEL_UNAVAILABLE')) throw error;
      report.retries.push(`${id}: ${message.slice(0, 160)}`);
      // The old message must be replaced before it is read again.
      await page.waitForTimeout(1_000);
    }
  }
}

try {
  await step('open the host application', async () => {
    await page.goto(base, { waitUntil: 'networkidle' });
  });
  await step('a direct request is refused', async () => {
    await press('direct');
    await passed('check', 'Direct request refused by the browser');
  });
  await step('build nym tunnel', async () => {
    const dead = page.locator('#tunnel[data-tone="bad"]');
    for (;;) {
      await press('connect');
      await page.getByText('Connected and verified').or(dead).first().waitFor({ state: 'visible', timeout: 180_000 });
      if (!(await dead.isVisible())) return;
      if (report.tunnelAttempts >= 3) throw new Error(await dead.innerText());
      report.tunnelAttempts += 1;
      await page.reload({ waitUntil: 'networkidle' });
    }
  });
  await step('create a private practice membership', async () => {
    await act('join', 'membership', 'Your practice membership is ready', 420_000);
  });
  await step('prove membership and read protected content', async () => {
    await act('open', 'status', 'Access granted for five minutes', 420_000);
    await see('zero-knowledge membership proof', 1_000);
  });
  await step('its own server admits the grant', async () => {
    await act('desk', 'admitted', 'The desk admitted you', 180_000);
  });
  await step('claim the one-time ticket on chain', async () => {
    await act('claim', 'ticket', 'Ticket claimed', 480_000);
    report.ticketTx = await page.locator('#ticket a').getAttribute('href').catch(() => null);
  });
  await step('a second claim is refused', async () => {
    await act('again', 'ticket', 'already claimed', 300_000);
  });
  await step('a stranger is refused', async () => {
    await act('outsider', 'refusal', 'Stranger refused', 300_000);
  });
  await step('withdrawn membership is refused', async () => {
    await act('revoke', 'refusal', 'Membership withdrawn', 600_000);
  });
  await step('without a tunnel the content is refused', async () => {
    await press('disconnect');
    await passed('check', 'Refused without a tunnel', 60_000);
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
