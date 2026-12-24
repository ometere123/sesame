/**
 * The built web application with the real Nym client, in a real browser: what it contacts before
 * and after someone presses Connect. Run after `pnpm build`.
 *
 *   pnpm test:preload
 *
 * Nothing here joins the mixnet. Every address outside the site is answered or refused by the test,
 * so the run shows what the page asks for, not that Nym works.
 */
import { chromium, expect, type BrowserContext } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { APP, checks, serve } from './support/web.ts';

const server = await serve(fileURLToPath(new URL('../../apps/web', import.meta.url)), 3983);
// The browser's only way out is this proxy, which writes down where each connection wanted to go and
// refuses it. It sees what the page's own request log does not: sockets opened inside a worker.
const wanted: string[] = [];
const proxy = createServer((_request, response) => void response.writeHead(502).end());
proxy.on('connect', (request, socket) => {
  wanted.push(request.url!);
  socket.end('HTTP/1.1 502 Refused by the test\r\n\r\n');
});
await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ proxy: { server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` } });
/** Connections a browser makes for itself have nothing to do with the page. */
const gateways = () => wanted.filter((target) => !/google|gstatic|chrome/.test(target));
const { check, results } = checks();

/**
 * The real public Nym directory, with every gateway made to announce one TLS port. The client asks
 * for it in a binary form in which a gateway's two ports follow each other: 9000, then 9001.
 */
const announcing = (port: number) => (url: URL) => {
  if (!url.hostname.endsWith('nymtech.net')) return null;
  const body = execFileSync('curl', ['-sS', '-m', '40', url.href], { maxBuffer: 1 << 27 });
  const usual = Buffer.from([0xfb, 0x28, 0x23, 0x01, 0xfb, 0x29, 0x23]);
  for (let at = body.indexOf(usual); at >= 0; at = body.indexOf(usual, at + 1)) body.writeUInt16LE(port, at + 5);
  return { status: 200, body };
};

interface Contact { at: 'before' | 'after'; url: string }

async function open(onOutside: (url: URL) => { status: number; body: Buffer } | null) {
  const contacts: Contact[] = [];
  const phase = { at: 'before' as Contact['at'] };
  const context: BrowserContext = await browser.newContext();
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === APP) {
      const response = await fetch(`${server.url}${url.pathname}${url.search}`, { redirect: 'manual' });
      const headers = Object.fromEntries([...response.headers].filter(([k]) => !['content-encoding', 'content-length', 'transfer-encoding'].includes(k)));
      return route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
    }
    contacts.push({ at: phase.at, url: url.href });
    const answer = onOutside(url);
    return answer ? route.fulfill({ ...answer, headers: { 'content-type': 'application/bincode', 'access-control-allow-origin': '*' } }) : route.abort();
  });
  context.on('page', (page) => page.on('websocket', (socket) => contacts.push({ at: phase.at, url: socket.url() })));
  const page = await context.newPage();
  return { context, page, contacts, phase };
}

try {
  await check('the page loads the Nym client, starts its worker, and contacts nobody', async () => {
    const { context, page, contacts, phase } = await open(() => null);
    const worker = page.waitForEvent('worker', { timeout: 60_000 });
    await page.goto(`${APP}/demo`);
    await worker;
    // The worker compiles its wasm as it starts. Give a client that would call out time to do so.
    await page.waitForTimeout(8000);
    expect(contacts).toEqual([]);
    expect(gateways()).toEqual([]);
    phase.at = 'after';
    await page.locator('.demo__bar').getByRole('button', { name: 'Connect to Nym' }).click();
    await expect.poll(() => contacts.length, { timeout: 30_000 }).toBeGreaterThan(0);
    // The same watch does see Nym once Connect is pressed, and nobody else.
    expect([...new Set(contacts.map((c) => new URL(c.url).hostname))].every((h) => h.endsWith('nymtech.net'))).toBe(true);
    console.log(`     first contact after Connect: ${contacts[0]!.url.slice(0, 90)}`);
    await context.close();
  });

  await check('a gateway on port 9001 is tried; one on another port is refused, and the page moves on', async () => {
    for (const port of [9443, 9001]) {
      const before = gateways().length;
      const { context, page } = await open(announcing(port));
      await page.goto(`${APP}/demo`);
      const started = Date.now();
      await page.locator('.demo__bar').getByRole('button', { name: 'Connect to Nym' }).click();
      await expect(page.getByText('Trying another gateway, 1 of 2')).toBeVisible({ timeout: 90_000 });
      const tried = gateways().slice(before);
      console.log(`     gateways on ${port}: ${tried.length} connections asked for${tried[0] ? ` (${tried[0]})` : ''}, given up after ${((Date.now() - started) / 1000).toFixed(1)} s`);
      if (port === 9001) expect(tried.length).toBeGreaterThan(0);
      else expect(tried).toEqual([]);
      expect(tried.every((target) => target.endsWith(':9001'))).toBe(true);
      await context.close();
    }
  });
} finally {
  await browser.close();
  server.stop();
  proxy.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
