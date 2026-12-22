import type { Metadata } from 'next';
import Link from 'next/link';
import { Page } from '@/components/portal/article';
import { articles, navigation } from '@/lib/content';

export const metadata: Metadata = { title: 'Documentation' };

export default function Documentation() {
  const summaries = new Map(articles('docs').map((a) => [`/docs/${a.slug}`, a.summary]));
  summaries.set('/docs/threat-model', 'What is defended against, how, and what remains.');
  return (
    <Page crumbs={['Documentation']} title="Saesame documentation" lead="How private, recurring access works here: for the people proving eligibility, the organisations granting it and anyone checking the claims.">
      <div className="row">
        <Link href="/docs/introduction" className="btn btn--primary">Start here</Link>
        <Link href="/developers" className="btn btn--line">Developer portal</Link>
        <Link href="/verify" prefetch={false} className="btn btn--line">Try the demo gate</Link>
      </div>
      {navigation('docs').map((group) => (
        <section key={group.title} className="index">
          <h2>{group.title}</h2>
          <ul>
            {group.items.map((item) => (
              <li key={item.href}>
                <Link href={item.href}>
                  <strong>{item.title}</strong>
                  <span>{summaries.get(item.href)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Page>
  );
}
