/**
 * The pages for members and organisers in a real browser. See support/web.ts for what is real.
 *
 *   pnpm test:console
 */
import { chromium, expect, type Page } from '@playwright/test';
import { join } from 'node:path';
import { parseEther } from 'viem';
import { APP, checks, SHOTS, startWeb } from './support/web.ts';

const web = await startWeb({ chainPort: 8983, webPort: 3983 });
const { check, results } = checks();
const { seen } = web;
const slow = { timeout: 60_000 };
const browser = await chromium.launch();

const connect = async (page: Page) => {
  await page.getByRole('main').getByRole('button', { name: 'Connect to Nym' }).first().click();
  await expect(page.locator('.topbar')).toContainText('Connected and verified', slow);
};
const signIn = async (page: Page, token: string) => {
  await page.getByLabel('Issuer token').fill(token);
  await page.getByRole('button', { name: 'Continue' }).click();
};

try {
  const context = await web.open(browser);

  await check('a claim shows its three steps and goes on after the page was closed', async () => {
    const first = await context.newPage();
    await first.goto(`${APP}/redeem#gate=${web.demo.gateId}`);
    await connect(first);
    await first.getByRole('button', { name: 'Demo member B' }).click();
    await web.chain.hold();
    await first.getByRole('button', { name: 'Redeem', exact: true }).click(slow);
    const claim = first.locator('.claim');
    const steps = (page: Page) => page.locator('.claim__steps li').evaluateAll((all) => all.map((li) => (li as HTMLElement).dataset.state));
    await expect(claim).toBeVisible(slow);
    await web.relay();
    await expect(claim).toHaveAttribute('data-stage', 'sent', slow);
    expect(await steps(first)).toEqual(['done', 'active', 'idle']);
    await first.close();

    // The page is gone. The chain goes on without it.
    await web.chain.block();
    await web.relay();
    const second = await context.newPage();
    await second.goto(`${APP}/redeem`);
    await expect(second.getByText('1 sealed receipt')).toBeVisible(slow);
    await connect(second);
    await second.getByRole('button', { name: 'Demo member B' }).click();
    await expect(second.locator('.claim')).toHaveAttribute('data-stage', 'on-chain', slow);
    expect(await steps(second)).toEqual(['done', 'done', 'active']);
    await second.screenshot({ path: join(SHOTS, 'claim-on-chain.png'), fullPage: true });
    await web.chain.release();
    await expect(second.locator('.claim')).toHaveAttribute('data-stage', 'final', slow);
    expect(await steps(second)).toEqual(['done', 'done', 'done']);
    await second.close();
  });

  await check('a demo ticket can be followed after its tab was closed', async () => {
    const tab = await context.newPage();
    await tab.goto(`${APP}/demo`);
    const press = (id: string) => tab.locator(`#step-${id}`).getByRole('button').first().click();
    await press('connect');
    await expect(tab.locator('#step-connect')).toHaveAttribute('data-state', 'ok', slow);
    await press('session');
    await expect(tab.locator('#step-session')).toHaveAttribute('data-state', 'ok', slow);
    await web.chain.hold();
    await press('redeem');
    await expect(tab.locator('#step-redeem .claim')).toBeVisible(slow);
    await web.relay();
    await expect(tab.locator('#step-redeem .claim')).toHaveAttribute('data-stage', 'sent', slow);
    await tab.close();
    await web.chain.release();

    const later = await context.newPage();
    await later.goto(`${APP}/demo`);
    const earlier = later.locator('section', { hasText: 'Your earlier ticket' });
    await expect(earlier.locator('.claim')).toHaveAttribute('data-stage', 'sent', slow);
    const kept = await later.evaluate(() => window.localStorage.getItem('saesame.demo.claim')!);
    expect(JSON.parse(kept).claim).toMatchObject({ ticketSecret: '0x', points: [] });
    await later.locator('#step-connect').getByRole('button').click();
    await expect(earlier.locator('.claim')).toHaveAttribute('data-stage', 'final', slow);
    await later.close();
  });

  await check('the owner sees gas, budget and a warning when a key runs low', async () => {
    const page = await context.newPage();
    await page.goto(`${APP}/issuer`);
    await connect(page);
    await signIn(page, web.stack.adminToken);
    const gas = page.locator('.panel', { has: page.getByRole('heading', { name: 'Gas' }) });
    await expect(gas).toContainText('claims left', slow);
    await expect(gas).toContainText('tBNB left');
    await expect(gas.locator('.notice')).toHaveCount(0);
    const { relayers } = (await web.stack.call<{ relayers: Array<{ address: string; balanceWei: string }> }>('GET', '/v1/issuer/relayers', { token: web.stack.adminToken })).data;
    const set = (wei: bigint) => web.stack.chain.publicClient.request({ method: 'anvil_setBalance' as never, params: [relayers[0]!.address, `0x${wei.toString(16)}`] as never });
    await set(parseEther('0.001'));
    try {
      await page.getByRole('button', { name: 'Refresh' }).first().click();
      await expect(gas.locator('.notice')).toContainText('The relayer is running out of gas', slow);
      await page.screenshot({ path: join(SHOTS, 'console-gas.png'), fullPage: true });
    } finally {
      await set(BigInt(relayers[0]!.balanceWei));
    }
    await page.close();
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
