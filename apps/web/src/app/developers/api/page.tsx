import type { Metadata } from 'next';
import Link from 'next/link';
import { Page } from '@/components/portal/article';
import { codeBlock } from '@/lib/content';
import { DEPLOYMENT } from '@/lib/deployment';
import captures from '../../../../content/captures.json';
import reference from '../../../../content/reference.json';

export const metadata: Metadata = { title: 'HTTP API reference' };

const AUTH: Record<string, string> = { none: 'No token', capability: 'Access grant', 'status-token': 'Status token', helper: 'Any access key', organiser: 'Organiser or owner key', owner: 'Owner key', scheduler: 'Scheduler token', session: 'Session token', telegram: 'Telegram’s webhook secret' };
const GROUPS = ['Holder', 'Issuer', 'Demo', 'Service'] as const;

interface Schema { type?: string; properties?: Record<string, Schema>; required?: string[]; items?: Schema; prefixItems?: Schema[]; anyOf?: Schema[]; pattern?: string; const?: unknown; minimum?: number; maximum?: number; minItems?: number; maxItems?: number; maxLength?: number; format?: string }

function typeOf(s: Schema): string {
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.anyOf) return s.anyOf.map(typeOf).join(' or ');
  if (s.type === 'array') return s.prefixItems ? `tuple of ${s.prefixItems.length}` : `${typeOf(s.items ?? {})}[]`;
  if (s.pattern?.startsWith('^0x[0-9a-f]{64}')) return 'bytes32 hex';
  if (s.pattern?.startsWith('^(0|[1-9]')) return 'decimal string';
  if (s.pattern?.includes('{43}')) return 'invitation token';
  if (s.format === 'uri') return 'URL';
  return s.type ?? 'value';
}

function Fields({ schema }: { schema: Schema }) {
  const required = new Set(schema.required ?? []);
  return (
    <div className="tablewrap" tabIndex={0}>
      <table>
        <thead><tr><th>Field</th><th>Type</th><th>Required</th></tr></thead>
        <tbody>
          {Object.entries(schema.properties ?? {}).map(([name, value]) => (
            <tr key={name}><td><code>{name}</code></td><td>{typeOf(value)}</td><td>{required.has(name) ? 'Yes' : 'No'}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ApiReference() {
  const examples = captures.responses as Record<string, unknown>;
  return (
    <Page crumbs={['Developers', 'Reference']} title="HTTP API" lead="Every route the service serves. Request schemas are generated from the validators the service runs." toc={reference.endpoints.map((e) => ({ id: e.id, title: e.title }))}>
      <p>
        Base URL <code>{DEPLOYMENT.apiUrl}</code>. See <Link href="/developers/conventions">conventions</Link> and <Link href="/developers/authentication">authentication</Link>. Example responses were captured from this deployment on {captures.capturedAt.slice(0, 10)}.
      </p>
      {GROUPS.map((group) => (
        <section key={group}>
          <h2 className="group">{group}</h2>
          {reference.endpoints.filter((e) => e.group === group).map((e) => (
            <section key={e.id} id={e.id} className="endpoint">
              <h3>{e.title}</h3>
              <p className="endpoint__line">
                <span className={`verb verb--${e.method.toLowerCase()}`}>{e.method}</span>
                <code>{e.path}</code>
                {e.flow && <span className="flow">{e.flow}</span>}
                <span className="muted small">{AUTH[e.auth]}</span>
              </p>
              <p>{e.description}</p>
              {'requestSchema' in e && <Fields schema={e.requestSchema as unknown as Schema} />}
              <p><strong>Returns</strong> <code>{e.response}</code></p>
              {e.errors.length > 0 && (
                <p className="codes">
                  <strong>Errors</strong>{' '}
                  {e.errors.map((code) => (
                    <Link key={code} href={`/developers/errors#${code.toLowerCase().replaceAll('_', '-')}`}><code>{code}</code></Link>
                  ))}
                </p>
              )}
              {examples[e.id] !== undefined && (
                <details>
                  <summary>Example response</summary>
                  <div dangerouslySetInnerHTML={{ __html: codeBlock(JSON.stringify(examples[e.id], null, 2), 'json') }} />
                </details>
              )}
            </section>
          ))}
        </section>
      ))}
    </Page>
  );
}
