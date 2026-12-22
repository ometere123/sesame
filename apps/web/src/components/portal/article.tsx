import Link from 'next/link';
import type { ReactNode } from 'react';
import { headings, navigation, render, type Article, type Section } from '@/lib/content';

export function Page({ crumbs, title, lead, toc, children }: { crumbs: string[]; title: string; lead?: string; toc?: Array<{ id: string; title: string }>; children: ReactNode }) {
  return (
    <div className="doc">
      <article className="prose">
        <p className="crumbs">{crumbs.join('  /  ')}</p>
        <h1>{title}</h1>
        {lead && <p className="lead">{lead}</p>}
        {children}
      </article>
      {toc && toc.length > 1 && (
        <nav className="toc" aria-label="On this page">
          <h4>On this page</h4>
          {toc.map((h) => (
            <a key={h.id} href={`#${h.id}`}>{h.title}</a>
          ))}
        </nav>
      )}
    </div>
  );
}

export function ArticlePage({ section, entry }: { section: Section; entry: Article }) {
  const flat = navigation(section).flatMap((g) => g.items);
  const at = flat.findIndex((i) => i.href === `/${section}/${entry.slug}`);
  const previous = flat[at - 1];
  const next = flat[at + 1];
  return (
    <Page crumbs={[section === 'docs' ? 'Documentation' : 'Developers', entry.group]} title={entry.title} lead={entry.summary} toc={headings(entry.body)}>
      <div dangerouslySetInnerHTML={{ __html: render(entry.body) }} />
      <div className="pager">
        {previous ? <Link href={previous.href}><small>Previous</small>{previous.title}</Link> : <span />}
        {next && <Link href={next.href} className="pager__next"><small>Next</small>{next.title}</Link>}
      </div>
    </Page>
  );
}
