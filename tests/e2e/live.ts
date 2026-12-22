/**
 * End-to-end run against the deployed application, API and contracts, over the real Nym mixnet.
 * Every step is a real user action in Chromium. Nothing is mocked or intercepted.
 *
 *   E2E_BASE=https://saesame.vercel.app SPARE=0 EXPECT_REVOKED=false tsx tests/e2e/live.ts
 */
import { chromium, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { sealCredential } from '../../packages/sdk/src/vault.ts';

const base = process.env.E2E_BASE ?? 'https://saesame.vercel.app';
const expectRevoked = process.env.EXPECT_REVOKED === 'true';
const demo = JSON.parse(readFileSync(new URL('../../apps/web/src/lib/demo.json', import.meta.url), 'utf8')) as {
  gateId: string;
  spares: Array<{ label: string; secret: string }>;
  revocable: { secret: string };
};
const spare = demo.spares[Number(process.env.SPARE ?? 0) % demo.spares.length]!;
const PROTECTED = ['https://saesame-api.delealufejoel.workers.dev', 'https://bsc-testnet-rpc.publicnode.com'];
const SHOTS = 'evidence/private/e2e';
const PASSPHRASE = 'public-test-passphrase';
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));

mkdirSync(SHOTS, { recursive: true });
mkdirSync('evidence/public', { recursive: true });

const report = {
  kind: 'saesame.e2e.live',
  base,
  runner: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local',
  commit: process.env.GITHUB_SHA ?? null,
  runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
  gateId: demo.gateId,
  expectRevoked,
  startedAt: new Date().toISOString(),
  finishedAt: '',
  status: 'failed',
  error: null as string | null,
  steps: [] as Array<{ name: string; ok: boolean; ms: number; detail?: string }>,
  trace: [] as string[],
  wire: { responsesFromProtectedOrigins: 0, refusedDirectAttempts: [] as string[], websockets: [] as string[], pageErrors: [] as string[], cspViolations: [] as string[] }
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
const page = await context.newPage();
context.on('response', (r) => {
  if (PROTECTED.includes(new URL(r.url()).origin)) report.wire.responsesFromProtectedOrigins += 1;
});
context.on('requestfailed', (r) => {
  const origin = new URL(r.url()).origin;
  if (PROTECTED.includes(origin)) report.wire.refusedDirectAttempts.push(`${origin} ${r.failure()?.errorText}`);
});
page.on('websocket', (w) => {
  const origin = new URL(w.url()).origin;
  if (!report.wire.websockets.includes(origin)) report.wire.websockets.push(origin);
});
page.on('pageerror', (e) => report.wire.pageErrors.push(e.message.slice(0, 300)));
page.on('console', (m) => {
  if (/Content Security Policy/i.test(m.text())) report.wire.cspViolations.push(m.text().slice(0, 300));
});

const see = (text: string | RegExp, timeout = 60_000) => page.getByText(text).first().waitFor({ state: 'visible', timeout });
const nav = (name: string) => page.locator('nav[aria-label="Console"]').getByRole('link', { name, exact: true }).click();

async function step(name: string, work: (page: Page) => Promise<string | void>): Promise<void> {
  const started = Date.now();
  try {
    const detail = await work(page);
    report.steps.push({ name, ok: true, ms: Date.now() - started, ...(detail ? { detail } : {}) });
    console.log(`ok   ${name} (${Date.now() - started} ms)${detail ? ` ${detail}` : ''}`);
  } catch (error) {
    report.steps.push({ name, ok: false, ms: Date.now() - started, detail: String((error as Error).message).split('\n')[0] });
    console.log(`FAIL ${name}`);
    throw error;
  } finally {
    await page.screenshot({ path: `${SHOTS}/${String(report.steps.length).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`, fullPage: true }).catch(() => {});
  }
}

async function restore(secretHex: string): Promise<void> {
  const file = JSON.stringify(await sealCredential(bytes(secretHex), PASSPHRASE));
  await nav('Credential');
  await page.locator('input[type=file]').setInputFiles({ name: 'credential.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  await page.getByLabel('Its passphrase').fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Restore' }).click();
  await see('Credential unlocked');
}

async function readDemoGate(): Promise<void> {
  await page.getByRole('button', { name: 'Use the demo gate' }).click();
  await see('Policy hash', 180_000);
}

try {
  await step('open verify page', async () => {
    await page.goto(`${base}/verify#gate=${demo.gateId}`, { waitUntil: 'networkidle' });
    await see('Connect to the Nym mixnet first');
  });
  await step('build nym tunnel', async () => {
    // A gateway that carries nothing is answered the way a visitor answers it: reload and connect again.
    const ready = page.getByText(/Connected and verified/).first();
    const reload = page.getByRole('button', { name: 'Reload to reconnect' }).first();
    for (let attempt = 1; ; attempt++) {
      await page.getByRole('button', { name: 'Connect to Nym' }).first().click();
      await ready.or(reload).first().waitFor({ state: 'visible', timeout: 180_000 });
      if (await ready.isVisible()) return attempt > 1 ? `tunnel ${attempt} carried traffic` : undefined;
      if (attempt >= 3) throw new Error('three tunnels carried nothing');
      await page.reload({ waitUntil: 'networkidle' });
    }
  });
  await step('read gate from chain and service', readDemoGate);
  await step('prove membership with demo member', async () => {
    await page.getByRole('button', { name: 'Demo member A' }).click();
    await page.getByRole('button', { name: 'Prove eligibility' }).click();
    await see('Access granted', 300_000);
  });
  await step('fetch protected content', async () => {
    await page.getByRole('link', { name: 'Open protected content' }).click();
    await page.getByRole('button', { name: 'Fetch through Nym' }).click();
    await see('zero-knowledge membership proof', 180_000);
  });
  await step('redeem a one-use ticket', async () => {
    await restore(spare.secret);
    await nav('Redeem on chain');
    await readDemoGate();
    await page.getByRole('button', { name: 'Redeem', exact: true }).click({ timeout: 180_000 });
    const confirmed = page.getByText('Yes: the finalized contract state holds your commitment.');
    const used = page.getByText('Already redeemed');
    await confirmed.or(used).first().waitFor({ timeout: 480_000 });
    if (await used.first().isVisible()) return `${spare.label} had already redeemed in an earlier run`;
    const link = await page.locator('a[href*="/tx/"]').first().getAttribute('href');
    // The receipt holds a ticket secret: what reaches the disk must be ciphertext only.
    const stored = await page.evaluate(() => Object.values(window.localStorage).join('\n'));
    if (!stored.includes('saesame.record') || /ticketSecret|statusToken/.test(stored)) throw new Error('the receipt is not stored sealed');
    return `confirmed ${link}; receipt stored encrypted`;
  });
  await step('second redemption is refused', async () => {
    await page.getByRole('button', { name: 'Redeem', exact: true }).click();
    await see('Already redeemed', 300_000);
  });
  await step(expectRevoked ? 'revoked member is refused' : 'revocable member still has access', async () => {
    await restore(demo.revocable.secret);
    await nav('Verify eligibility');
    await readDemoGate();
    await page.getByRole('button', { name: 'Prove eligibility' }).click();
    await see(expectRevoked ? 'This credential is not in the group' : 'Access granted', 300_000);
  });
  await step('live routing check', async () => {
    await nav('Routing evidence');
    await page.getByRole('button', { name: 'Run the check' }).click();
    await see('Direct request: refused by the browser', 180_000);
    await see(/Through Nym: answered/, 180_000);
  });

  await step('issuer console refuses a wrong token', async () => {
    await nav('Overview');
    const wrong = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
    await page.getByLabel('Issuer token').fill(wrong);
    await page.getByRole('button', { name: 'Continue' }).click();
    await see('The token was not accepted.', 180_000);
  });

  await page.getByRole('button', { name: /^Requests \(/ }).click();
  report.trace = (await page.locator('.trace li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).reverse();
  report.status = report.wire.responsesFromProtectedOrigins === 0 && report.wire.pageErrors.length === 0 ? 'passed' : 'failed';
} catch (error) {
  report.error = String((error as Error).message).slice(0, 600);
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync('evidence/public/e2e-live.json', `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=e2e-live::${JSON.stringify(report).replaceAll('%', '%25')}`);
  await browser.close();
  process.exit(report.status === 'passed' ? 0 : 1);
}
