/** Which browser a local test runs in: BROWSER=firefox or webkit, Chromium otherwise. */
import { chromium, devices, firefox, webkit, type BrowserContextOptions } from '@playwright/test';

export const ENGINE = (process.env.BROWSER ?? 'chromium') as 'chromium' | 'firefox' | 'webkit';
const engine = { chromium, firefox, webkit }[ENGINE];
if (!engine) throw new Error(`BROWSER is chromium, firefox or webkit, not ${ENGINE}`);

export const launch = () => engine.launch();

/** The size and user agent of a phone. Not a phone. Firefox has no emulation of touch screens. */
const { isMobile: _touch, ...pixel } = devices['Pixel 7']!;
export const PHONE: BrowserContextOptions = ENGINE === 'webkit' ? devices['iPhone 14']! : ENGINE === 'firefox' ? pixel : devices['Pixel 7']!;
/** Widths of phones in use, from the narrowest up. */
export const PHONE_WIDTHS = [320, 360, 390, 430];
