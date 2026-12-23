'use client';
import type { IssuerAccount, IssuerClient } from '@saesame/sdk';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { RequireTunnel } from './connection';
import { Button, Empty, Failure, Field, Notice, Status } from './ui';

/**
 * Makes an owner key in this browser. It sends nothing and grants nothing by itself: the key works
 * only once whoever controls the Cloudflare account stores its fingerprint on the Worker.
 */
function OwnerKeySetup() {
  const [made, setMade] = useState<{ key: string; fingerprint: string } | null>(null);
  const generate = async () => {
    const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
    setMade({ key, fingerprint: Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('') });
  };
  return (
    <details className="panel setup" style={{ maxWidth: 520 }}>
      <summary>Do you run this service? Set up or replace the owner key</summary>
      <div className="stack">
        <p className="muted small">The key is made here and never leaves this browser. It does nothing until its fingerprint is stored on the service, which needs the Cloudflare account.</p>
        {made ? (
          <>
            <p className="small"><strong>1. Save the key</strong> in a password manager. It is not shown again.</p>
            <CopyField label="Owner key" value={made.key} />
            <p className="small"><strong>2. Store this fingerprint</strong> as the secret <code>ADMIN_AUTH_SECRET</code>: Cloudflare dashboard, Workers &amp; Pages, <code>saesame-api</code>, Settings, Variables and Secrets.</p>
            <CopyField label="Fingerprint (SHA-256 of the key)" value={made.fingerprint} />
            <p className="small"><strong>3. Sign in above</strong> with the key. The previous one stops working.</p>
            <div className="row"><Button small variant="line" onClick={() => setMade(null)}>Clear from this page</Button></div>
          </>
        ) : (
          <div className="row"><Button small variant="line" onClick={() => void generate()}>Make a key</Button></div>
        )}
      </div>
    </details>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copyfield">
      <Field label={label}>
        <input readOnly value={value} className="mono" onFocus={(e) => e.currentTarget.select()} />
      </Field>
      <Button small onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  );
}

/** An access key at the only moment it can be read. */
export function NewKey({ label, value, onDone }: { label: string; value: string; onDone(): void }) {
  return (
    <Notice tone="warn" title={`Copy the access key for ${label} now`}>
      It is shown once and kept only as a fingerprint. Send it over a channel you trust: whoever has it can sign in.
      <CopyField label={`Access key for ${label}`} value={value} />
      <div className="row" style={{ marginTop: 10 }}><Button small variant="line" onClick={onDone}>I have copied it</Button></div>
    </Notice>
  );
}

const ROLE: Record<IssuerAccount['role'], string> = { owner: 'You run this service', organiser: 'Organiser', helper: 'Helper' };

/** Pages for organisers need Nym first, then an access key, which stays in memory. */
export function IssuerOnly({ children, roles = ['owner', 'organiser'] }: { children: ReactNode; roles?: Array<IssuerAccount['role']> }) {
  const { account, signIn, signOut } = useRuntime();
  const [value, setValue] = useState('');
  const enter = useTask(async () => {
    await signIn(value.trim());
    setValue('');
  });
  if (account) {
    return (
      <RequireTunnel>
        <div className="stack">
          <div className="row row--between">
            <Status tone="ok">{account.role === 'owner' ? ROLE.owner : `${ROLE[account.role]}: ${account.label}`}</Status>
            <Button small variant="line" onClick={signOut}>Sign out</Button>
          </div>
          {roles.includes(account.role) ? children : <Empty title="Not part of your role">Your access key does not cover this page.</Empty>}
        </div>
      </RequireTunnel>
    );
  }
  return (
    <div className="stack">
      <RequireTunnel>
        <form className="panel stack" style={{ maxWidth: 520 }} onSubmit={(e: FormEvent) => { e.preventDefault(); void enter.run(); }}>
          <h2 className="h3">Sign in to organise</h2>
          <p className="muted small">With the access key you were given. It is sent only through Nym and never stored in this browser. Members do not need anything on this page.</p>
          <Field label="Access key">
            <input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
          </Field>
          <Failure error={enter.error} />
          <div className="row"><Button type="submit" variant="primary" busy={enter.busy} disabled={value.trim().length < 16}>Sign in</Button></div>
        </form>
      </RequireTunnel>
      <OwnerKeySetup />
    </div>
  );
}

/** Loads an organiser's data when the page opens and on demand. */
export function useIssuerData<T>(read: (issuer: IssuerClient) => Promise<T>) {
  const { withIssuer, account, tunnelUp } = useRuntime();
  const [data, setData] = useState<T | null>(null);
  const load = useTask(useCallback(async () => setData(await withIssuer(read)), [withIssuer, read]));
  const { run } = load;
  useEffect(() => {
    if (account && tunnelUp) void run();
    else setData(null);
  }, [account, tunnelUp, run]);
  return { data, reload: run, busy: load.busy, error: load.error, view: <Failure error={load.error} /> };
}
