'use client';
import { useState } from 'react';
import { RequireTunnel } from '@/components/connection';
import { Button, Failure, Notice } from '@/components/ui';
import { attemptDirect } from '@/lib/direct';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

export function LiveCheck() {
  const { withClient } = useRuntime();
  const [result, setResult] = useState<{ direct: 'refused' | 'sent'; ms: number; chain: string } | null>(null);
  const check = useTask(async () => {
    setResult(null);
    const direct = await attemptDirect();
    const started = Date.now();
    const health = await withClient((client) => client.getServiceHealth());
    setResult({ direct, ms: Date.now() - started, chain: health.chain });
  });

  return (
    <RequireTunnel>
      <div className="panel stack">
        <h2 className="h3">Live check, in this browser</h2>
        <p className="muted">
          First, try to reach the service directly: your browser should refuse before anything leaves. Then ask the same question through Nym.
        </p>
        <div className="row"><Button variant="primary" busy={check.busy} onClick={() => void check.run()}>Run the check</Button></div>
        <Failure error={check.error} />
        {result && (
          <>
            <Notice tone={result.direct === 'refused' ? 'ok' : 'error'} title={result.direct === 'refused' ? 'Direct request: refused by the browser' : 'Direct request was not blocked'}>
              {result.direct === 'refused' ? 'This page is not allowed to connect to the service directly, so no connection was opened.' : 'This browser does not enforce that rule. Do not rely on it for privacy.'}
            </Notice>
            <Notice tone="ok" title={`Through Nym: answered in ${(result.ms / 1000).toFixed(2)} s`}>
              {result.chain === 'ok' ? 'The service also found its contracts on BNB testnet as expected.' : 'The service could not check its contracts on BNB testnet.'}
            </Notice>
          </>
        )}
      </div>
    </RequireTunnel>
  );
}
