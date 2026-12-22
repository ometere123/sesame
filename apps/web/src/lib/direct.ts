'use client';
import { DEPLOYMENT } from './deployment';

/** Asks the browser to connect directly to the gate service. The security policy must refuse. */
export function attemptDirect(): Promise<'refused' | 'sent'> {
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
