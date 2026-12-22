import type { ReactNode } from 'react';
import { Footer, SiteNav } from '@/components/site';
import { DocsNav } from './nav';

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteNav />
      <div className="container docs">
        <DocsNav />
        <article className="prose">{children}</article>
      </div>
      <Footer />
    </>
  );
}
