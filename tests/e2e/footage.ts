/**
 * Records the deployed Field Library in 4K while one member uses it over the real Nym mixnet.
 *
 *   tsx tests/e2e/footage.ts
 *
 * Nothing on the page is changed or replayed. Frames are kept with the time each was taken, so a
 * wait that is shortened later can be labelled with its real length; pointer positions and the
 * boxes of the messages shown are kept beside them. Each settled page is also kept whole.
 */
import { chromium, type Locator } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

const base = process.env.E2E_CONSUMER ?? 'https://saesame-consumer.vercel.app';
const PROTECTED = ['https://saesame-api.delealufejoel.workers.dev', 'https://bsc-testnet-rpc.publicnode.com'];
const OUT = 'evidence/private/footage';
const LONG = 480_000;
mkdirSync(OUT, { recursive: true });

// Three device pixels to one, set on the browser itself: an emulated scale is photographed at 720p.
const browser = await chromium.launch({ args: ['--force-device-scale-factor=3', '--window-size=1280,720', '--hide-scrollbars'] });
const page = await (await browser.newContext({ viewport: null })).newPage();
const cdp = await page.context().newCDPSession(page);

const started = Date.now();
const now = () => Date.now() - started;
const log = {
  base,
  commit: process.env.GITHUB_SHA ?? null,
  runId: process.env.GITHUB_RUN_ID ?? null,
  startedAt: new Date(started).toISOString(),
  status: 'failed',
  error: null as string | null,
  retries: [] as string[],
  directResponses: [] as string[],
  frames: [] as Array<{ n: number; t: number }>,
  shots: [] as Array<{ name: string; from: number; to: number }>,
  pointer: [] as Array<{ t: number; x: number; y: number; click?: true }>,
  waits: [] as Array<{ name: string; from: number; to: number }>,
  boxes: [] as Array<{ t: number; name: string; x: number; y: number; width: number; height: number; scrollY: number; text: string }>,
  plates: [] as Array<{ t: number; name: string }>
};
page.on('response', (r) => {
  const url = new URL(r.url());
  if (PROTECTED.includes(url.origin) || (url.origin === new URL(base).origin && url.pathname.startsWith('/api/'))) log.directResponses.push(url.host + url.pathname);
});

/* Waits are sampled slowly, everything else as fast as the browser gives frames. */
let slow = false;
let rolling = true;
let last = '';
const camera = (async () => {
  while (rolling) {
    const t = now();
    // While a page is being replaced there is nothing to photograph.
    const data = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92, optimizeForSpeed: true }).then((r) => r.data, () => last);
    if (data !== last) {
      last = data;
      const n = log.frames.push({ n: log.frames.length, t }) - 1;
      writeFileSync(`${OUT}/${String(n).padStart(5, '0')}.jpg`, Buffer.from(data, 'base64'));
    }
    await new Promise((r) => setTimeout(r, slow ? 400 : Math.max(0, 33 - (now() - t))));
  }
})();

let at = { x: 900, y: 640 };
const rest = (ms: number) => page.waitForTimeout(ms);

async function point(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const from = at;
  for (let i = 1; i <= 24; i++) {
    const k = i / 24;
    const e = k * k * (3 - 2 * k);
    at = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
    await page.mouse.move(at.x, at.y);
    log.pointer.push({ t: now(), ...at });
    await rest(16);
  }
  await rest(350);
}

async function press(target: Locator): Promise<void> {
  await point(target);
  log.pointer.push({ t: now(), ...at, click: true });
  await page.mouse.click(at.x, at.y);
}

async function box(name: string, target: Locator): Promise<void> {
  const b = await target.boundingBox();
  if (b) log.boxes.push({ t: now(), name, ...b, scrollY: await page.evaluate(() => window.scrollY), text: (await target.innerText()).slice(0, 300) });
}

/** The whole page as it stands, longer than the window. */
async function plate(name: string): Promise<void> {
  log.plates.push({ t: now(), name });
  await page.screenshot({ path: `${OUT}/plate-${name}.png`, fullPage: true });
}

async function shot(name: string, work: () => Promise<void>): Promise<void> {
  const from = now();
  try {
    await work();
  } finally {
    log.shots.push({ name, from, to: now() });
    console.log(`${name}: ${now() - from} ms, ${log.frames.length} frames`);
  }
}

/** Presses, then waits for success; a request the mixnet dropped is tried again and recorded. */
async function ask(name: string, button: () => Locator, task: string, done: Locator): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    await press(button());
    const from = now();
    await rest(2_500);
    slow = true;
    const failed = page.locator(`[id="notice-${task}"].notice--bad`);
    await done.or(failed).first().waitFor({ state: 'visible', timeout: LONG }).finally(() => (slow = false));
    log.waits.push({ name, from, to: now() });
    await rest(1_800);
    if (await done.isVisible()) return;
    const message = await failed.innerText();
    if (attempt >= 4 || !/TUNNEL_(UNAVAILABLE|TIMEOUT)/.test(message)) throw new Error(message);
    log.retries.push(`${name}: ${message.slice(0, 160)}`);
  }
}

const button = (name: string) => () => page.getByRole('button', { name, exact: true });

try {
  await page.goto(base, { waitUntil: 'networkidle' });
  await shot('home', async () => {
    await rest(1_500);
    await plate('home');
    await press(page.locator('main').getByRole('link', { name: 'Get a library card' }).first());
    await rest(1_200);
  });
  await shot('card', async () => {
    await plate('join');
    await box('steps', page.locator('.steps'));
    await box('fingerprint', page.locator('.steps li').nth(1));
    await ask('card', button('Get my library card'), 'join', page.locator('#card-ready'));
    await box('ready', page.locator('#card-ready'));
    await plate('ready');
    await rest(1_500);
  });
  await shot('read', async () => {
    await press(page.getByRole('link', { name: 'Go to my shelf' }));
    await rest(1_200);
    await plate('shelf');
    await press(page.locator('#shelf-page').getByRole('link', { name: 'Reading the tide line' }).last());
    await rest(1_000);
    await ask('read', button('Open this publication'), 'read:tide-line', page.locator('#reading-state[data-state="authorized"]'));
    await plate('read');
  });
  await shot('reserve', async () => {
    await press(page.getByRole('navigation').first().getByRole('link', { name: 'Events' }));
    await rest(1_200);
    const reserve = () => page.getByRole('button', { name: /^(Reserve my place|Send it again|Check on my reservation|Try again)$/ });
    await ask('reserve', reserve, 'reserve', page.locator('#ticket'));
    await page.locator('#ticket').scrollIntoViewIfNeeded();
    await rest(600);
    await box('ticket', page.locator('#ticket'));
    await box('not-recorded', page.locator('#ticket dl > div').nth(1).locator('dd'));
    await plate('ticket');
    await rest(1_500);
  });
  await shot('second', async () => {
    await ask('second', button('Try to reserve a second place'), 'again', page.locator('#notice-again.notice--ok'));
    await page.locator('#notice-again').scrollIntoViewIfNeeded();
    await box('refused', page.locator('#notice-again'));
    await plate('refused');
    await rest(1_500);
  });
  await shot('withdraw', async () => {
    await press(page.getByRole('navigation').first().getByRole('link', { name: 'My card' }));
    await rest(1_200);
    await press(button('Withdraw this practice card')());
    await rest(900);
    const again = page.getByRole('button', { name: 'Check on the withdrawal' });
    const confirm = page.getByRole('dialog').getByRole('button', { name: 'Withdraw it' });
    let first = true;
    await ask('withdraw', () => (first ? ((first = false), confirm) : again), 'withdraw', page.locator('#notice-withdraw.notice--ok'));
    await page.locator('#notice-withdraw').scrollIntoViewIfNeeded();
    await box('withdrawn', page.locator('#notice-withdraw'));
    await plate('withdrawn');
    await rest(2_000);
  });
  await shot('after', async () => {
    await page.evaluate(() => (location.hash = '#/read/tide-line'));
    await page.locator('#reading-state[data-state="revoked"]').waitFor();
    await rest(1_500);
    await box('closed', page.locator('#reading-state'));
    await plate('closed');
  });
  if (log.directResponses.length) throw new Error('a protected origin answered directly');
  log.status = 'passed';
} catch (error) {
  log.error = String((error as Error).message).slice(0, 600);
} finally {
  rolling = false;
  await camera.catch(() => {});
  writeFileSync(`${OUT}/log.json`, `${JSON.stringify(log, null, 1)}\n`);
  console.log(JSON.stringify({ ...log, frames: log.frames.length, pointer: log.pointer.length }, null, 1));
  await browser.close();
  process.exit(log.status === 'passed' ? 0 : 1);
}
