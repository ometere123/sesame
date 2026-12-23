// node scripts/share-image.mjs: draws apps/web/public/share.png, the picture shown with a shared link.
// Twenty members, one ticket, and no line that says which of them claimed it.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const font = (path) => readFileSync(new URL(`../apps/web/node_modules/${path}`, import.meta.url)).toString('base64');
const sans = font('@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2');
const mono = font('@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2');

const members = Array.from({ length: 20 }, (_, i) => ({ x: 660 + (i % 5) * 58, y: 176 + Math.floor(i / 5) * 58 }));
// Every member's line enters the mix; one line leaves it, and it starts from none of them.
const lines = members.map(({ x, y }, i) => `<path d="M${x + 13} ${y + 13} C ${x + 90} ${y + 13}, 930 ${255 + (i % 4) * 9}, 985 ${268 + (i % 4) * 4}" />`).join('');
const dots = members.map(({ x, y }) => `<circle cx="${x + 13}" cy="${y + 13}" r="13" />`).join('');

const html = `<!doctype html><style>
@font-face { font-family: Sans; font-weight: 400 700; src: url(data:font/woff2;base64,${sans}) }
@font-face { font-family: Mono; font-weight: 500; src: url(data:font/woff2;base64,${mono}) }
* { margin: 0; box-sizing: border-box }
body { width: 1200px; height: 630px; background: #0c100e; color: #eef3f0; font-family: Sans; position: relative; overflow: hidden }
.brand { position: absolute; left: 72px; top: 64px; display: flex; gap: 16px; align-items: center; font-size: 34px; font-weight: 600; letter-spacing: -0.02em }
h1 { position: absolute; left: 72px; top: 196px; width: 540px; font-size: 76px; line-height: 1; letter-spacing: -0.045em; font-weight: 600 }
h1 span { color: #9aa59f }
p { position: absolute; left: 72px; bottom: 66px; font: 500 21px Mono; color: #9aa59f }
svg.scene { position: absolute; inset: 0 }
</style>
<div class="brand"><svg width="52" height="52" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1f2723"/><path d="M8 11h6c4 0 4 10 8 10h2M8 21h6c1.6 0 2.5-1.6 3.3-3.4M24 11h-2c-1.5 0-2.4 1.4-3.2 3.1" fill="none" stroke="#d2f562" stroke-width="2.4" stroke-linecap="round"/></svg>Saesame</div>
<h1>Claim what’s yours. <span>Without saying who you are.</span></h1>
<p>Membership proofs · BNB testnet · Nym mixnet</p>
<svg class="scene" width="1200" height="630" fill="none">
  <g stroke="#3a453f" stroke-width="1.5">${lines}</g>
  <g fill="#9aa59f">${dots}</g>
  <path d="M985 274 H1020" stroke="#d2f562" stroke-width="3" stroke-linecap="round"/>
  <g transform="translate(1020 226)">
    <path d="M10 0 H98 A10 10 0 0 1 108 10 V36 A12 12 0 0 0 108 60 V86 A10 10 0 0 1 98 96 H10 A10 10 0 0 1 0 86 V60 A12 12 0 0 0 0 36 V10 A10 10 0 0 1 10 0 Z" fill="#d2f562"/>
    <path d="M36 49 l12 12 l25 -27" stroke="#0c100e" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
  <text x="1074" y="360" text-anchor="middle" fill="#9aa59f" font-family="Mono" font-size="17" font-weight="500">one claim</text>
  <text x="789" y="416" text-anchor="middle" fill="#9aa59f" font-family="Mono" font-size="17" font-weight="500">twenty members</text>
</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: 'apps/web/public/share.png' });
await browser.close();
