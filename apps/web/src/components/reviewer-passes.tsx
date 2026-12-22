'use client';
import { useCallback, useState, type FormEvent } from 'react';
import { DEPLOYMENT } from '@/lib/deployment';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { CopyField } from './issuer';
import { Button, Failure, Field } from './ui';

interface Issued {
  passes: string[];
  expiresAt: number;
}

/**
 * Single-use links into the capacity kept for reviewers, for both applications. The service stores
 * only their hashes, so this is the one time they can be read. A pass travels in the link's
 * fragment, which a browser never sends to a server.
 */
export function ReviewerPasses() {
  const { adminToken, protectedCall } = useRuntime();
  const [count, setCount] = useState('3');
  const [days, setDays] = useState('7');
  const [issued, setIssued] = useState<Issued | null>(null);

  const create = useTask(
    useCallback(async () => {
      setIssued(
        await protectedCall('F2', 'Create reviewer passes', async (transport) => {
          const response = await transport.privacyFetch(`${DEPLOYMENT.apiUrl}/v1/issuer/demo-passes`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({ count: Number(count), ttlHours: Number(days) * 24 })
          });
          const reply = (await response.json()) as { ok: boolean; data?: Issued; error?: { code: string; message: string } };
          if (!reply.ok || !reply.data) throw Object.assign(new Error(reply.error?.message ?? 'The request failed.'), { code: reply.error?.code ?? 'INTERNAL' });
          return reply.data;
        })
      );
    }, [adminToken, count, days, protectedCall])
  );

  return (
    <div className="panel stack">
      <h2 className="h3">Reviewer passes</h2>
      <p className="muted small">
        A pass admits one practice session even when the public queue is full. Each works once, in the guided demo or in Field Library, whichever is opened first. It grants nothing else.
      </p>
      <form
        className="row"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void create.run();
        }}
      >
        <Field label="Passes">
          <input type="number" min={1} max={20} required value={count} onChange={(e) => setCount(e.target.value)} />
        </Field>
        <Field label="Valid for (days)">
          <input type="number" min={1} max={30} required value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        <Button type="submit" variant="line" busy={create.busy}>
          Create passes
        </Button>
      </form>
      <Failure error={create.error} />
      {issued && (
        <div className="stack">
          <p className="small">
            <strong>Copy these now.</strong> They are not shown again. Valid until {new Date(issued.expiresAt * 1000).toLocaleString()}. Send each only to the person it is for.
          </p>
          {issued.passes.map((pass, i) => (
            <div key={pass} className="stack">
              <CopyField label={`Pass ${i + 1}: guided demo`} value={`${window.location.origin}/demo#pass=${pass}`} />
              <CopyField label={`Pass ${i + 1}: Field Library`} value={`${DEPLOYMENT.consumerOrigin}/#pass=${pass}`} />
            </div>
          ))}
          <div className="row">
            <Button small variant="line" onClick={() => setIssued(null)}>
              Clear from this page
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
