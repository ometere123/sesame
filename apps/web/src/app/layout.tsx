import '@fontsource-variable/instrument-sans';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { RuntimeProvider } from '@/lib/runtime';
import { THEME_SCRIPT } from '@/lib/theme-script';

// Every page is rendered per request so the CSP nonce can be applied. Nothing protected is read on
// the server: pages render a shell, and all gate data is fetched by the browser through Nym.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { default: 'Saesame — Get in without saying who you are', template: '%s · Saesame' },
  description: 'Members prove they qualify without saying who they are: proofs made in the browser, rules enforced on BNB testnet, and protected requests sent through the Nym mixnet or not at all.',
  referrer: 'no-referrer'
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0c100e' }
  ]
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <RuntimeProvider>{children}</RuntimeProvider>
      </body>
    </html>
  );
}
