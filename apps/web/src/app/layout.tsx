import '@fontsource-variable/instrument-sans';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { RuntimeProvider } from '@/lib/runtime';

// Every page is rendered per request so the CSP nonce can be applied. Nothing protected is read on
// the server: pages render a shell, and all gate data is fetched by the browser through Nym.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { default: 'Saesame — Prove access. Conceal the trail.', template: '%s · Saesame' },
  description: 'Verify eligibility without exposing identity: local zero-knowledge membership proofs, a BNB testnet root registry, and protected requests that go through the Nym mixnet or not at all.',
  referrer: 'no-referrer'
};

export const viewport: Viewport = { themeColor: '#ffffff' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <RuntimeProvider>{children}</RuntimeProvider>
      </body>
    </html>
  );
}
