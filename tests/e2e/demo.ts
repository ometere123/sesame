/**
 * Plays the whole guided demo on the deployed site, over the real Nym mixnet: every button, in
 * order, ending with the disconnect. Each step must report that the expected thing happened.
 *
 *   E2E_BASE=https://saesame.vercel.app tsx tests/e2e/demo.ts
 *   DEVICE='Pixel 7' tsx tests/e2e/demo.ts     the same journey in an emulated phone browser
 *   AUTO=1 tsx tests/e2e/demo.ts               one press of "Run every step for me"
 */
import { chromium, devices } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const base = process.env.E2E_BASE ?? 'https://saesame.vercel.app';
const PROTECTED = ['https://saesame-api.delealufejoel.workers.dev', 'https://bsc-testnet-rpc.publicnode.com'];
const SHOTS = 'evidence/private/e2e';
const STEPS = ['connect', 'session', 'prove', 'read', 'redeem', 'replay', 'outsider', 'revoke', 'after', 'direct', 'disconnect'];

mkdirSync(SHOTS, { recursive: true });
mkdirSync('evidence/public', { recursive: true });

const DEVICE = process.env.DEVICE;
const AUTO = process.env.AUTO === '1';
const name = DEVICE ? 'mobile' : 'demo';

const report = {
  kind: `saesame.e2e.${name}`,
  /** An emulated phone profile in desktop Chromium, not a physical device. */
  device: DEVICE ?? null,
  oneClick: AUTO,
  base,
  runner: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local',
  commit: process.env.GITHUB_SHA ?? null,
  runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
  startedAt: new Date().toISOString(),
  finishedAt: '',
  status: 'failed',
  error: null as string | null,
  session: null as unknown,
  /** Tunnels tried before one carried traffic. The page reloads itself for another gateway. */
  tunnelAttempts: 1,
  wire: {
    responsesFromProtectedOrigins: 0,
    websockets: [] as string[],
    pageErrors: [] as string[],
    /** The circuit files must be asked for as the page opens, never while a member acts. */
    circuitRequestsDuringSteps: 0,
    /** Paths the site's host was asked for between the first step and the last. */
    siteRequestsDuringSteps: [] as string[]
  }
};

const browser = await chromium.launch();
// RECORD=1 keeps a video of the run, paced so each result can be read.
const RECORD = process.env.RECORD === '1';
const size = { width: 1280, height: 800 };
const context = await browser.newContext(
  DEVICE ? devices[DEVICE]! : { viewport: RECORD ? size : { width: 1366, height: 900 }, ...(RECORD ? { recordVideo: { dir: `${SHOTS}/video`, size } } : {}) }
);
const page = await context.newPage();
context.on('response', (r) => {
  if (PROTECTED.includes(new URL(r.url()).origin)) report.wire.responsesFromProtectedOrigins += 1;
});
let stepping = false;
/** A page load asks for the circuit files, as it should: only requests outside one are counted. */
let opening = true;
page.on('load', () => {
  const opened = () => void (opening = false);
  page.waitForLoadState('networkidle').then(opened, opened);
});
context.on('request', (r) => {
  if (r.isNavigationRequest() && r.frame() === page.mainFrame()) {
    if (stepping) report.tunnelAttempts += 1;
    opening = true;
  }
  const url = new URL(r.url());
  if (!stepping || opening || url.origin !== new URL(base).origin) return;
  if (url.pathname.startsWith('/artifacts/')) report.wire.circuitRequestsDuringSteps += 1;
  report.wire.siteRequestsDuringSteps.push(url.pathname);
});
page.on('websocket', (w) => {
  const origin = new URL(w.url()).origin;
  if (!report.wire.websockets.includes(origin)) report.wire.websockets.push(origin);
});
page.on('pageerror', (e) => report.wire.pageErrors.push(e.message.slice(0, 300)));

try {
  await page.goto(`${base}/demo`, { waitUntil: 'networkidle' });
  const runAll = () => page.getByRole('button', { name: 'Run every step for me' }).click({ timeout: 60_000 });
  stepping = true;
  if (AUTO) await runAll();
  for (const id of STEPS) {
    const row = page.locator(`#step-${id}`);
    if (RECORD) await row.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    if (!AUTO) await row.getByRole('button').click({ timeout: 60_000 });
    const settled = row.and(page.locator('[data-state="ok"], [data-state="bad"]'));
    // The page tries three gateways by itself, and offers a reload only once none of them worked.
    const gaveUp = page.locator('.demo__bar').getByRole('button', { name: 'Reload to reconnect' });
    if (id === 'connect') {
      await settled.or(gaveUp).first().waitFor({ timeout: 600_000 });
      if (await gaveUp.isVisible()) throw new Error(`no working tunnel in ${report.tunnelAttempts} attempts`);
    }
    await settled.waitFor({ timeout: 600_000 });
    const state = await row.getAttribute('data-state');
    const text = (await row.locator('.demo__result').innerText()).replace(/\s+/g, ' ');
    console.log(`${state === 'ok' ? 'ok  ' : 'FAIL'} ${id}: ${text}`);
    await page.screenshot({ path: `${SHOTS}/${name}-${String(STEPS.indexOf(id) + 1).padStart(2, '0')}-${id}.png` }).catch(() => {});
    if (state !== 'ok') throw new Error(`${id}: ${text}`);
    if (RECORD) await page.waitForTimeout(3_500);
  }
  stepping = false;
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report' }).first().click();
  report.session = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  await page.screenshot({ path: `${SHOTS}/${name}-final.png`, fullPage: true });
  const { responsesFromProtectedOrigins, circuitRequestsDuringSteps, pageErrors } = report.wire;
  report.status = responsesFromProtectedOrigins === 0 && circuitRequestsDuringSteps === 0 && pageErrors.length === 0 ? 'passed' : 'failed';
} catch (error) {
  report.error = String((error as Error).message).slice(0, 600);
  await page.screenshot({ path: `${SHOTS}/${name}-failed.png`, fullPage: true }).catch(() => {});
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(`evidence/public/e2e-${name}.json`, `${JSON.stringify(report, null, 2)}\n`);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=e2e-${name}::${JSON.stringify(report).replaceAll('%', '%25')}`);
  else console.log(JSON.stringify(report, null, 2));
  await context.close();
  await browser.close();
  process.exit(report.status === 'passed' ? 0 : 1);
}
