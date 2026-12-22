'use client';
import type { IssuerClient } from '@saesame/sdk';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { RequireTunnel } from './connection';
import { Button, Failure, Field, Status } from './ui';

/** Issuer pages need the tunnel first, then the operator token, which stays in memory. */
export function IssuerOnly({ children }: { children: ReactNode }) {
  const { adminToken, setAdminToken } = useRuntime();
  const [value, setValue] = useState('');
  return (
    <RequireTunnel>
      {adminToken ? (
        <div className="stack">
          <div className="row row--between">
            <Status tone="ok">Issuer token held in this tab</Status>
            <Button small variant="line" onClick={() => setAdminToken(null)}>Sign out</Button>
          </div>
          {children}
        </div>
      ) : (
        <form className="panel stack" style={{ maxWidth: 520 }} onSubmit={(e: FormEvent) => { e.preventDefault(); setAdminToken(value.trim()); setValue(''); }}>
          <h2 className="h3">Sign in as the issuer</h2>
          <p className="muted small">The operator token is sent only through the mixnet, and is never stored. This deployment has one issuer; holders do not need anything on this page.</p>
          <Field label="Issuer token">
            <input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
          </Field>
          <div className="row"><Button type="submit" variant="primary" disabled={value.trim().length < 16}>Continue</Button></div>
        </form>
      )}
    </RequireTunnel>
  );
}

/** Loads issuer data when the page opens and on demand. */
export function useIssuerData<T>(read: (issuer: IssuerClient) => Promise<T>) {
  const { withIssuer, adminToken, status } = useRuntime();
  const [data, setData] = useState<T | null>(null);
  const load = useTask(useCallback(async () => setData(await withIssuer(read)), [withIssuer, read]));
  const { run } = load;
  useEffect(() => {
    if (adminToken && status === 'ready') void run();
    else setData(null);
  }, [adminToken, status, run]);
  return { data, reload: run, busy: load.busy, error: load.error, view: <Failure error={load.error} /> };
}
