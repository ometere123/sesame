/**
 * The first minute of the web application in a real browser. See support/web.ts for what is real.
 *
 *   pnpm test:web
 */
import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanReport } from '../../scripts/normal-report.mjs';
import { JARGON } from '../../apps/web/src/lib/jargon.ts';
import { people } from '../integration/support/people.ts';
import { APP, checks, SHOTS, startWeb } from './support/web.ts';
import { launch, PHONE, PHONE_WIDTHS } from './support/engine.ts';

const web = await startWeb({ chainPort: 8981, webPort: 3981 });
const { check, results } = checks();
const { seen, faults } = web;
const slow = { timeout: 90_000 };
const browser = await launch();

const progress = (page: Page) => page.getByRole('progressbar', { name: 'Checks passed' });
const step = (page: Page, id: string) => page.locator(`#step-${id}`);
const press = (page: Page, id: string) => step(page, id).getByRole('button').first().click();
const passes = async (page: Page, id: string) => {
  await press(page, id);
  await expect(step(page, id)).toHaveAttribute('data-state', 'ok', slow);
};

try {
  const context = await web.open(browser);
  const page = await context.newPage();

  await check('opening the demo loads the Nym code and sends nothing', async () => {
    await page.goto(`${APP}/demo`);
    await expect.poll(() => seen.loads, slow).toBe(1);
    expect(seen.setups).toEqual([]);
    expect(seen.requests).toEqual([]);
    expect(seen.escaped).toEqual([]);
  });

  await check('connecting asks for ten exits of fifteen seconds', async () => {
    await passes(page, 'connect');
    expect(seen.setups).toHaveLength(1);
    expect(seen.setups[0]).toMatchObject({ iprMaxAttempts: 10, iprAttemptTimeoutMs: 15_000 });
  });

  await check('while the group is made, the shared card opens a note and leaves the shared ticket alone', async () => {
    await press(page, 'session');
    const shared = page.getByRole('region', { name: 'Shared demo group' });
    await expect(shared).toContainText('Shared with every visitor', slow);
    await shared.getByRole('button', { name: 'Open the shared note' }).click();
    await expect(shared.getByText('Field notes for members')).toHaveCount(1, slow);
    await expect(shared).toContainText('Accepted');
    await page.screenshot({ path: join(SHOTS, 'demo-shared.png'), fullPage: true });
    await expect(step(page, 'session')).toHaveAttribute('data-state', 'ok', slow);
    const claims = await (await web.stack.db()).prepare(`SELECT COUNT(*) AS n FROM operations WHERE kind = 'redeem' AND gate_id = ?1`).bind(web.demo.gateId).first<{ n: number }>();
    expect(claims!.n).toBe(0);
  });

  await check('the session says which day it ends', async () => {
    const expires = page.locator('.demo__side dt', { hasText: 'Expires' }).locator('xpath=following-sibling::dd[1]');
    const day = new Date(Date.now() + 7 * 86_400_000).getFullYear();
    await expect(expires).toContainText(String(day));
  });

  await check('the note shows its title once', async () => {
    await passes(page, 'prove');
    await passes(page, 'read');
    const note = step(page, 'read').locator('figure');
    await expect(note.getByText('Field notes for members')).toHaveCount(1);
    await expect(note).toContainText('You are reading this');
  });

  await check('after a reload, connecting from the header still counts as the first step', async () => {
    await page.reload();
    await expect(progress(page)).toHaveAttribute('aria-valuenow', '3');
    await page.locator('.demo__bar').getByRole('button', { name: 'Connect to Nym' }).click();
    await expect(step(page, 'connect')).toHaveAttribute('data-state', 'ok', slow);
    await expect(progress(page)).toHaveAttribute('aria-valuenow', '4');
  });

  await check('the rest runs by itself and ends on eleven of eleven, calmly', async () => {
    await page.getByRole('button', { name: 'Run every step for me' }).click();
    await expect(progress(page)).toHaveAttribute('aria-valuenow', '11', { timeout: 150_000 });
    await expect(page.getByRole('heading', { name: 'All 11 checks passed' })).toBeVisible();
    await expect(page.locator('.demo__bar')).toContainText('Disconnected');
    await expect(page.getByText('Connection unavailable')).toHaveCount(0);
    await expect(page.locator('.status--bad, .notice--error, .notice--warn')).toHaveCount(0);
    await page.screenshot({ path: join(SHOTS, 'demo-end.png'), fullPage: true });
  });

  await check('a finished demo is still finished after a reload', async () => {
    await page.reload();
    await expect(progress(page)).toHaveAttribute('aria-valuenow', '11');
    await expect(page.getByRole('heading', { name: 'All 11 checks passed' })).toBeVisible();
  });

  await check('the downloaded report is one the evidence script accepts', async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download report' }).first().click()]);
    const report = JSON.parse(readFileSync(await download.path(), 'utf8')) as { site: string; contracts: Record<string, string> };
    const own = Object.fromEntries(Object.entries(report.contracts).map(([name, address]) => [name, { address }]));
    // It names this test's own contracts, so it could never enter the real evidence.
    const deployed = JSON.parse(readFileSync('deployments/bsc-testnet.json', 'utf8')) as { contracts: Record<string, { address: string }> };
    if (Object.values(own).every((c) => !Object.values(deployed.contracts).some((d) => d.address.toLowerCase() === c.address.toLowerCase()))) expect(() => cleanReport(report, deployed.contracts)).toThrow('other contracts');
    const clean = cleanReport(report, own);
    expect(clean.steps.every((s) => s.ok)).toBe(true);
    expect(clean.transactions.map((t) => t.kind)).toEqual(['create_gate', 'register_action', 'redeem', 'advance_root']);
  });

  await check('two gateways that fail are replaced by themselves, and the run goes on', async () => {
    const other = await web.open(browser);
    const tab = await other.newPage();
    await tab.goto(`${APP}/demo`);
    faults.failSetups = 2;
    const before = seen.setups.length;
    await tab.getByRole('button', { name: 'Run every step for me' }).click();
    await expect(tab.getByText('Trying another gateway, 1 of 2')).toBeVisible(slow);
    await tab.screenshot({ path: join(SHOTS, 'demo-retry.png') });
    await expect(tab.getByText('Trying another gateway, 2 of 2')).toBeVisible(slow);
    await expect(step(tab, 'connect')).toHaveAttribute('data-state', 'ok', slow);
    expect(seen.setups.length - before).toBe(3);
    // Nothing was pressed after the reloads.
    await expect(step(tab, 'prove')).toHaveAttribute('data-state', 'ok', slow);
    await other.close();
  });

  await check('a full demo says so, still opens a note with the shared card and points to the evidence', async () => {
    const db = await web.stack.db();
    await db.prepare(`UPDATE rate_counters SET count = count + 1000 WHERE bucket LIKE 'demo-day:%'`).run();
    const other = await web.open(browser);
    const tab = await other.newPage();
    try {
      await tab.goto(`${APP}/demo`);
      await tab.getByRole('button', { name: 'Run every step for me' }).click();
      const session = step(tab, 'session');
      await expect(session).toHaveAttribute('data-code', 'RATE_LIMITED', slow);
      await expect(session).toContainText('no place for another group right now');
      await expect(session.getByRole('link', { name: 'see the evidence' })).toHaveAttribute('href', '/evidence');
      await session.getByRole('button', { name: 'Open the shared note' }).click();
      await expect(session.getByText('Field notes for members')).toHaveCount(1, slow);
      await tab.screenshot({ path: join(SHOTS, 'demo-full.png'), fullPage: true });
    } finally {
      await db.prepare(`UPDATE rate_counters SET count = count - 1000 WHERE bucket LIKE 'demo-day:%'`).run();
      await other.close();
    }
  });

  await check('after three gateways the page stops and asks', async () => {
    const other = await web.open(browser);
    const tab = await other.newPage();
    await tab.goto(`${APP}/verify`);
    faults.failSetups = 5;
    const before = seen.setups.length;
    const requests = seen.requests.length;
    await tab.getByRole('main').getByRole('button', { name: 'Connect to Nym' }).click();
    await expect(tab.getByText('3 gateways were tried')).toBeVisible(slow);
    await tab.waitForTimeout(4000);
    expect(seen.setups.length - before).toBe(3);
    expect(seen.requests.length).toBe(requests);
    faults.failSetups = 0;
    await tab.getByRole('main').getByRole('button', { name: 'Reload to reconnect' }).click();
    await expect(tab.locator('.topbar')).toContainText('Connected and verified', slow);
    await other.close();
  });

  await check('the policy refuses a socket to the service except on the port gateways use', async () => {
    const tab = await context.newPage();
    await tab.goto(`${APP}/`);
    const refused = await tab.evaluate(async () => {
      const blocked: string[] = [];
      document.addEventListener('securitypolicyviolation', (e) => blocked.push(e.blockedURI));
      for (const url of ['wss://api.saesame.test/x', 'wss://rpc.saesame.test/x', 'wss://gateway.saesame.test:9001/x']) {
        try { new WebSocket(url).onerror = () => {}; } catch { /* refused */ }
      }
      await new Promise((r) => setTimeout(r, 500));
      return blocked.map((b) => new URL(b).host).sort();
    });
    expect(refused).toEqual(['api.saesame.test', 'rpc.saesame.test']);
    await tab.close();
  });

  await check('a shared link carries a card with its own title and the picture', async () => {
    const tab = await context.newPage();
    for (const [path, title] of [['/', 'Saesame'], ['/demo', 'Guided demo']] as const) {
      await tab.goto(`${APP}${path}`);
      const tag = (name: string) => tab.locator(`meta[property="${name}"], meta[name="${name}"]`).first().getAttribute('content');
      expect(await tag('og:title')).toContain(title);
      expect(await tag('twitter:card')).toBe('summary_large_image');
      expect(await tag('og:image')).toBe('https://saesame.vercel.app/share.png');
      expect(await tag('twitter:image')).toBe('https://saesame.vercel.app/share.png');
    }
    const picture = await tab.evaluate(async () => {
      const image = new Image();
      image.src = '/share.png';
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    expect(picture).toEqual([1200, 630]);
    await tab.close();
  });

  await check('every way in of the break-in page is refused for real, and it says by whom', async () => {
    // Somebody has used card D before, as on the live deployment.
    const { gateId, actionId, claimed } = web.demo;
    const member = await people(web.stack).member();
    await member.followClaim(await member.submitClaim(await member.prepareClaim({ gateId: gateId as `0x${string}`, actionId, secret: Buffer.from(claimed[0]!.secret, 'hex') })), { intervalMs: 500 });
    const other = await web.open(browser);
    const tab = await other.newPage();
    await tab.goto(`${APP}/`);
    await expect(tab.getByRole('heading', { level: 1 })).toContainText('Claim what’s yours');
    await tab.getByRole('link', { name: 'Try to break in' }).first().click();
    await expect(tab.getByRole('heading', { name: 'Six ways in that must not work.' })).toBeVisible();
    await tab.getByRole('button', { name: 'Connect to Nym and try all six' }).click();
    await expect(tab.getByRole('main').getByRole('status').first()).toHaveText('6 of 6 refused', { timeout: 150_000 });
    const attack = (id: string) => tab.locator(`#attack-${id}`);
    await expect(attack('second')).toContainText('The contract on BNB testnet');
    await expect(attack('second')).toContainText('AlreadyRedeemed');
    await expect(attack('outsider')).toContainText('proof checker on BNB testnet');
    await expect(attack('removed')).toContainText('You were in a moment ago');
    await expect(attack('removed').locator('a[href*="/tx/0x"]')).toHaveCount(1);
    await expect(attack('copied')).toContainText('Refused by: The service');
    await expect(attack('direct')).toContainText('Your own browser');
    await expect(attack('tunnel')).toContainText('nothing was sent');
    expect((await tab.locator('main').innerText()).match(JARGON)).toBeNull();
    await tab.screenshot({ path: join(SHOTS, 'break-in.png'), fullPage: true });
    await tab.setViewportSize({ width: 390, height: 844 });
    expect(await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await other.close();
  });

  await check('every public page fits every phone width', async () => {
    const phone = await web.open(browser, PHONE);
    const tab = await phone.newPage();
    const wide: string[] = [];
    for (const path of ['/', '/demo', '/break-in', '/join', '/credentials', '/verify', '/access', '/redeem', '/routing', '/settings', '/telegram', '/issuer', '/evidence', '/docs', '/docs/issuer-guide', '/developers', '/developers/quickstart', '/developers/api']) {
      await tab.goto(`${APP}${path}`);
      for (const width of PHONE_WIDTHS) {
        await tab.setViewportSize({ width, height: 780 });
        const over = await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (over > 0) wide.push(`${path} at ${width}: ${over}px`);
      }
    }
    expect(wide).toEqual([]);
    await tab.goto(`${APP}/`);
    await tab.setViewportSize({ width: 390, height: 780 });
    await tab.screenshot({ path: join(SHOTS, 'landing-phone.png') });
    await phone.close();
  });

  await check('the landing page opens with one member claiming one benefit', async () => {
    const tab = await context.newPage();
    await tab.goto(`${APP}/`);
    const text = (await tab.locator('main').innerText()).replaceAll(/\s+/g, ' ');
    expect(text.slice(0, 500)).toContain('Ada claims hers');
    expect(text).not.toMatch(/\b(first|untraceable|fully anonymous)\b(?! (one|request|claim))/i);
    await tab.screenshot({ path: join(SHOTS, 'landing.png') });
    await tab.close();
  });

  await check('nothing left without the mixnet and the console is clean', async () => {
    expect(seen.escaped).toEqual([]);
    expect(seen.pageErrors).toEqual([]);
    expect(seen.consoleErrors).toEqual([]);
  });
} finally {
  await browser.close();
  await web.stop();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
