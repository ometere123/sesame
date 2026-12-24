/**
 * Field Library, the separately hosted application, on its own origin over the real Nym mixnet.
 *
 *   E2E_CONSUMER=https://saesame-consumer.vercel.app tsx tests/e2e/consumer.ts
 *
 * With REVIEWER_PASS_FILE set, it runs the reviewer's way in instead: the single-use pass is read
 * from that file, carried in the link's fragment, and never written to any log or report.
 */
import { chromium, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const base = process.env.E2E_CONSUMER ?? 'https://saesame-consumer.vercel.app';
const PROTECTED = ['https://saesame-api.delealufejoel.workers.dev', 'https://bsc-testnet-rpc.publicnode.com'];
const SHOTS = 'evidence/private/e2e';
const pass = process.env.REVIEWER_PASS_FILE ? readFileSync(process.env.REVIEWER_PASS_FILE, 'utf8').trim() : null;
const kind = pass ? 'reviewer' : 'consumer';
const clean = (text: string) => (pass ? text.replaceAll(pass, '[pass]') : text);

mkdirSync(SHOTS, { recursive: true });
mkdirSync('evidence/public', { recursive: true });

const report = {
  kind: `saesame.e2e.${kind}`,
  base,
  runner: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local',
  commit: process.env.GITHUB_SHA ?? null,
  runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
  startedAt: new Date().toISOString(),
  finishedAt: '',
  status: 'failed',
  error: null as string | null,
  steps: [] as Array<{ name: string; ok: boolean; ms: number }>,
  /** Tunnels tried before one carried traffic. The page reloads itself for another gateway. */
  tunnelAttempts: 0,
  trace: [] as string[],
  ticketTx: null as string | null,
  retries: [] as string[],
  wire: { responsesFromProtectedOrigins: 0, websockets: [] as string[], answeredDirectly: [] as string[], pageErrors: [] as string[], requestsCarryingThePass: 0, circuitRequestsAfterOpening: 0 }
};

const browser = await chromium.launch();
const size = { width: 1280, height: 900 };
const context = await browser.newContext({ viewport: size, ...(process.env.RECORD ? { recordVideo: { dir: `${SHOTS}/video`, size } } : {}) });
const page = await context.newPage();
let opened = false;
context.on('request', (r) => {
  // The circuit files are asked for as the page opens, never while a card is being used.
  if (opened && new URL(r.url()).pathname.startsWith('/artifacts/')) report.wire.circuitRequestsAfterOpening += 1;
  if (pass && `${r.url()}${JSON.stringify(r.headers())}${r.postData() ?? ''}`.includes(pass)) report.wire.requestsCarryingThePass += 1;
});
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
page.on('pageerror', (e) => report.wire.pageErrors.push(clean(e.message).slice(0, 300)));

async function step(name: string, work: () => Promise<void>): Promise<void> {
  const started = Date.now();
  let ok = false;
  try {
    await work();
    ok = true;
  } finally {
    report.steps.push({ name, ok, ms: Date.now() - started });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} (${Date.now() - started} ms)`);
    await page.screenshot({ path: `${SHOTS}/${kind}-${report.steps.length}.png`, fullPage: true }).catch(() => {});
  }
}

const go = (p: Page, hash: string) => p.evaluate((h) => (location.hash = h), hash);

/** A page load asks for the circuit files, as it should: only requests outside one are counted. */
async function opening(load: () => Promise<unknown>): Promise<void> {
  const counting = opened;
  opened = false;
  await load();
  opened = counting;
}

/** Builds the tunnel. The page replaces a gateway that carries nothing by reloading itself, twice. */
async function connect(): Promise<void> {
  report.tunnelAttempts += 1;
  await opening(async () => {
    const reloaded = () => void (report.tunnelAttempts += 1);
    page.on('load', reloaded);
    try {
      await page.getByRole('button', { name: 'Connect', exact: true }).click();
      const dead = page.getByRole('button', { name: 'Reload to reconnect' });
      await page.getByText('Connected through Nym').or(dead).first().waitFor({ state: 'visible', timeout: 600_000 });
      if (await dead.isVisible()) throw new Error('No tunnel carried traffic in three attempts.');
      await page.waitForLoadState('networkidle');
    } finally {
      page.off('load', reloaded);
    }
  });
}

/**
 * Presses a button and waits for what success looks like. A request the mixnet dropped is tried
 * again, as the page asks the visitor to do; every such retry is recorded. Anything else ends it.
 */
async function act(button: string, task: string, succeeded: () => Promise<boolean>, timeout: number, before: () => Promise<void> = async () => {}): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    await before();
    await page.getByRole('button', { name: button, exact: true }).click({ timeout: 60_000 });
    const failed = page.locator(`[id="notice-${task}"].notice--bad`);
    const until = Date.now() + timeout;
    while (!(await failed.isVisible()) && !(await succeeded())) {
      if (Date.now() > until) throw new Error(`${button}: nothing happened in ${timeout / 1000}s`);
      await page.waitForTimeout(500);
    }
    if (!(await failed.isVisible())) return;
    const message = await failed.innerText();
    if (attempt >= 4 || !/TUNNEL_(UNAVAILABLE|TIMEOUT)/.test(message)) throw new Error(message);
    report.retries.push(`${task}: ${message.slice(0, 160)}`);
    if (await page.getByRole('button', { name: 'Reload to reconnect' }).isVisible()) {
      await opening(() => page.reload({ waitUntil: 'networkidle' }));
      await connect();
    }
    await page.waitForTimeout(1_000);
  }
}

const shows = (selector: string, text?: string) => async () => {
  const node = page.locator(selector).first();
  return (await node.isVisible()) && (text === undefined || (await node.innerText()).includes(text));
};
const noticed = async (task: string) => page.locator(`[id="notice-${task}"].notice--ok`).isVisible();

async function card(): Promise<void> {
  if (!pass) {
    await go(page, '#/join');
    return act('Get my library card', 'join', shows('#card-ready'), 420_000);
  }
  // The pass may not have been registered yet: the runner publishes only its hash and waits.
  for (let attempt = 1; ; attempt++) {
    // A link differing only in its fragment does not reload the page, so leave it first.
    await page.goto('about:blank');
    await opening(() => page.goto(`${base}/#pass=${pass}`, { waitUntil: 'networkidle' }));
    await expect(page.locator('#pass-ready')).toBeVisible({ timeout: 30_000 });
    expect(page.url().includes(pass), 'the pass left the address bar').toBe(false);
    await connect();
    try {
      return await act('Get my library card', 'join', shows('#card-ready'), 420_000);
    } catch (error) {
      if (attempt >= 20 || !String((error as Error).message).includes('PASS_INVALID')) throw error;
      report.retries.push('join: the pass is not registered yet');
      await page.waitForTimeout(30_000);
    }
  }
}

async function readOne(): Promise<void> {
  await go(page, '#/read/tide-line');
  await act('Open this publication', 'read:tide-line', shows('#reading-state[data-state="authorized"]', 'Where to stand'), 420_000);
}

try {
  await step('open the library', async () => {
    await page.goto(base, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1 })).toContainText('It knows you belong');
  });
  opened = true;

  if (pass) {
    await step('a reviewer link admits a card into reserved capacity', card);
    await step('prove membership and read a publication', readOne);
  } else {
    await step('a direct request is refused', async () => {
      await go(page, '#/technology');
      await act('Try a direct request', 'direct', () => noticed('direct'), 60_000);
    });
    await step('build nym tunnel', connect);
    await step('get a library card', card);
    await step('prove membership and read a publication', readOne);
  }

  await step('its own server admits the visit slip', async () => {
    await go(page, '#/desk');
    await act('Check in at the desk', 'desk', shows('#slip', 'Admitted'), 420_000);
  });

  if (!pass) {
    await step('reserve the one place on chain', async () => {
      await go(page, '#/events');
      const resume = async () => void (await go(page, '#/events'));
      for (let attempt = 1; ; attempt++) {
        const button = page.getByRole('button', { name: /^(Reserve my place|Send it again|Check on my reservation|Try again)$/ });
        await act((await button.innerText()).trim(), 'reserve', shows('#ticket'), 480_000, resume).catch((error: unknown) => {
          if (attempt >= 3) throw error;
        });
        if (await page.locator('#ticket').isVisible()) break;
      }
      report.ticketTx = await page.locator('#ticket a.hash').getAttribute('href');
    });
    await step('a second place is refused', async () => {
      await act('Try to reserve a second place', 'again', shows('#notice-again', 'already reserved'), 300_000);
    });
    await step('a stranger is refused', async () => {
      await go(page, '#/technology');
      await act('Try to get in as a stranger', 'stranger', () => noticed('stranger'), 300_000);
    });
    await step('a withdrawn card is refused', async () => {
      await go(page, '#/card');
      await page.getByRole('button', { name: 'Withdraw this practice card' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Withdraw it' }).click();
      const failed = page.locator('#notice-withdraw.notice--bad');
      await page.locator('#notice-withdraw.notice--ok').or(failed).first().waitFor({ timeout: 600_000 });
      for (let attempt = 1; await failed.isVisible(); attempt++) {
        const message = await failed.innerText();
        if (attempt >= 3 || !/TUNNEL_(UNAVAILABLE|TIMEOUT)/.test(message)) throw new Error(message);
        report.retries.push(`withdraw: ${message.slice(0, 160)}`);
        await page.getByRole('button', { name: 'Check on the withdrawal' }).click();
        await page.locator('#notice-withdraw.notice--ok').or(failed).first().waitFor({ timeout: 600_000 });
      }
      await go(page, '#/read/tide-line');
      await expect(page.locator('#reading-state')).toHaveAttribute('data-state', 'revoked');
    });
    await step('without a tunnel nothing protected is sent', async () => {
      await go(page, '#/technology');
      await page.getByRole('button', { name: 'Disconnect and try to read' }).click();
      await expect(page.locator('#notice-disconnect')).toContainText('Refused without a tunnel', { timeout: 60_000 });
    });
  }

  await go(page, '#/technology');
  report.trace = await page.locator('#log li').allInnerTexts();
  const { responsesFromProtectedOrigins, pageErrors, requestsCarryingThePass, circuitRequestsAfterOpening } = report.wire;
  report.status = !responsesFromProtectedOrigins && !pageErrors.length && !requestsCarryingThePass && !circuitRequestsAfterOpening ? 'passed' : 'failed';
} catch (error) {
  report.error = clean(String((error as Error).message)).slice(0, 600);
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(`evidence/public/e2e-${kind}.json`, `${JSON.stringify(report, null, 2)}\n`);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=e2e-${kind}::${JSON.stringify(report).replaceAll('%', '%25')}`);
  else console.log(JSON.stringify(report, null, 2));
  await context.close();
  await browser.close();
  process.exit(report.status === 'passed' ? 0 : 1);
}
