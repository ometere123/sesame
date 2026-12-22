import type { Metadata } from 'next';
import { Page } from '@/components/portal/article';
import { slugify } from '@/lib/content';
import reference from '../../../../content/reference.json';

export const metadata: Metadata = { title: 'Error codes' };

export default function Errors() {
  return (
    <Page crumbs={['Developers', 'Reference']} title="Error codes" lead="Every code means nothing was granted. Service codes arrive in the response envelope; the SDK and transport raise their own.">
      {(['Service', 'SDK', 'Transport'] as const).map((origin) => (
        <section key={origin}>
          <h2>{origin}</h2>
          <div className="tablewrap" tabIndex={0}>
            <table>
              <thead><tr><th>Code</th><th>HTTP</th><th>Retry</th><th>Meaning</th></tr></thead>
              <tbody>
                {reference.errors.filter((e) => e.origin === origin).map((e) => (
                  <tr key={e.code} id={slugify(e.code)}>
                    <td><code>{e.code}</code></td>
                    <td>{e.status ?? '—'}</td>
                    <td>{e.retryable ? 'Can help' : 'No'}</td>
                    <td>{e.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </Page>
  );
}
