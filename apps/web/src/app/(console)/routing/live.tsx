'use client';
import { useState } from 'react';
import { RequireTunnel } from '@/components/connection';
import { Button, Failure, Notice } from '@/components/ui';
import { DEPLOYMENT } from '@/lib/deployment';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

/** Asks the browser to connect directly to the gate service. It must refuse. */
function attemptDirect(): Promise<'refused' | 'sent'> {
  return new Promise((resolve) => {
    let violated = false;
    const onViolation = (event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective === 'connect-src') violated = true;
    };
    document.addEventListener('securitypolicyviolation', onViolation);
    const finish = () => setTimeout(() => {
      document.removeEventListener('securitypolicyviolation', onViolation);
      resolve(violated ? 'refused' : 'sent');
    }, 150);
    // Deliberately not privacyFetch: this is the test that the direct path is closed.
    // eslint-disable-next-line no-restricted-globals
    fetch(`${DEPLOYMENT.apiUrl}/v1/health`, { credentials: 'omit', referrerPolicy: 'no-referrer' }).then(finish, finish);
  });
}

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
        <h3>Live check, in this browser</h3>
        <p className="muted">
          First, try to reach the gate service directly: your browser should refuse before anything leaves. Then ask the same question through the mixnet.
        </p>
        <div className="row"><Button variant="primary" busy={check.busy} onClick={() => void check.run()}>Run the check</Button></div>
        <Failure error={check.error} />
        {result && (
          <>
            <Notice tone={result.direct === 'refused' ? 'ok' : 'error'} title={result.direct === 'refused' ? 'Direct request: refused by the browser' : 'Direct request was not blocked'}>
              {result.direct === 'refused' ? 'The page’s security policy does not list the gate service, so no direct connection was opened.' : 'The security policy is not being enforced here. Do not rely on this browser for privacy.'}
            </Notice>
            <Notice tone="ok" title={`Through Nym: answered in ${(result.ms / 1000).toFixed(2)} s`}>
              The service reports its contract check as “{result.chain}”.
            </Notice>
          </>
        )}
      </div>
    </RequireTunnel>
  );
}
