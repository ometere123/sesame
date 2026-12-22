'use client';
import type { IssuerClient } from '@saesame/sdk';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { RequireTunnel } from './connection';
import { Button, Failure, Field, Status } from './ui';

/**
 * Makes an operator token in this browser. It sends nothing and grants nothing by itself: the token
 * works only once whoever controls the Cloudflare account stores its digest on the Worker.
 */
function TokenSetup() {
  const [made, setMade] = useState<{ token: string; digest: string } | null>(null);
  const generate = async () => {
    const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
    setMade({ token, digest: Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('') });
  };
  return (
    <details className="panel setup" style={{ maxWidth: 520 }}>
      <summary>Set up or replace the operator token</summary>
      <div className="stack">
        <p className="muted small">For the owner of this deployment. The token is made here and never leaves this browser. It does nothing until its digest is stored on the Worker, which needs the Cloudflare account.</p>
        {made ? (
          <>
            <p className="small"><strong>1. Save the token</strong> in a password manager. It is not shown again.</p>
            <CopyField label="Operator token" value={made.token} />
            <p className="small"><strong>2. Store this digest</strong> as the secret <code>ADMIN_AUTH_SECRET</code>: Cloudflare dashboard, Workers &amp; Pages, <code>saesame-api</code>, Settings, Variables and Secrets.</p>
            <CopyField label="Digest (SHA-256 of the token)" value={made.digest} />
            <p className="small"><strong>3. Sign in above</strong> with the token. The previous token stops working.</p>
            <div className="row"><Button small variant="line" onClick={() => setMade(null)}>Clear from this page</Button></div>
          </>
        ) : (
          <div className="row"><Button small variant="line" onClick={() => void generate()}>Generate a token</Button></div>
        )}
      </div>
    </details>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <Field label={label}>
        <input readOnly value={value} className="mono" onFocus={(e) => e.currentTarget.select()} />
      </Field>
      <div className="row">
        <Button small onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
    </div>
  );
}

/** Issuer pages need the tunnel first, then the operator token, which stays in memory. */
export function IssuerOnly({ children }: { children: ReactNode }) {
  const { adminToken, setAdminToken } = useRuntime();
  const [value, setValue] = useState('');
  if (adminToken) {
    return (
      <RequireTunnel>
        <div className="stack">
          <div className="row row--between">
            <Status tone="ok">Issuer token held in this tab</Status>
            <Button small variant="line" onClick={() => setAdminToken(null)}>Sign out</Button>
          </div>
          {children}
        </div>
      </RequireTunnel>
    );
  }
  return (
    <div className="stack">
      <RequireTunnel>
        <form className="panel stack" style={{ maxWidth: 520 }} onSubmit={(e: FormEvent) => { e.preventDefault(); setAdminToken(value.trim()); setValue(''); }}>
          <h2 className="h3">Sign in as the issuer</h2>
          <p className="muted small">The operator token is sent only through the mixnet, and is never stored. This deployment has one issuer; holders do not need anything on this page.</p>
          <Field label="Issuer token">
            <input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
          </Field>
          <div className="row"><Button type="submit" variant="primary" disabled={value.trim().length < 16}>Continue</Button></div>
        </form>
      </RequireTunnel>
      <TokenSetup />
    </div>
  );
}

/** Loads issuer data when the page opens and on demand. */
export function useIssuerData<T>(read: (issuer: IssuerClient) => Promise<T>) {
  const { withIssuer, adminToken, tunnelUp } = useRuntime();
  const [data, setData] = useState<T | null>(null);
  const load = useTask(useCallback(async () => setData(await withIssuer(read)), [withIssuer, read]));
  const { run } = load;
  useEffect(() => {
    if (adminToken && tunnelUp) void run();
    else setData(null);
  }, [adminToken, tunnelUp, run]);
  return { data, reload: run, busy: load.busy, error: load.error, view: <Failure error={load.error} /> };
}
