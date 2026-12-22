'use client';
import Link from 'next/link';
import { useState } from 'react';
import { TunnelStatusLabel } from '@/components/connection';
import { Button, ExplorerLink, Notice, PageHead } from '@/components/ui';
import { DEPLOYMENT } from '@/lib/deployment';
import { useRuntime } from '@/lib/runtime';
import { eraseAll } from '@/lib/storage';

export function Settings() {
  const { tunnelUp, disconnect, claims, lockedReceipts, sealed, access, setAccess, adminToken, setAdminToken } = useRuntime();
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <PageHead eyebrow="Settings and recovery" title="This browser, this network">
        What is configured, what is stored here, and how to get back in when something goes wrong.
      </PageHead>
      <div className="stack" style={{ maxWidth: 760 }}>
        <div className="panel stack">
          <h2 className="h3">Network</h2>
          <dl className="kv">
            <dt>Mixnet tunnel</dt>
            <dd><TunnelStatusLabel /></dd>
            <dt>Gate service</dt>
            <dd className="mono small">{DEPLOYMENT.apiUrl}</dd>
            <dt>BNB testnet RPC</dt>
            <dd className="mono small">{DEPLOYMENT.rpcUrl}</dd>
            <dt>Registry</dt>
            <dd><ExplorerLink kind="address" value={DEPLOYMENT.contracts.registry} /></dd>
            <dt>ActionGate</dt>
            <dd><ExplorerLink kind="address" value={DEPLOYMENT.contracts.actionGate} /></dd>
            <dt>Trusted issuer</dt>
            <dd><ExplorerLink kind="address" value={DEPLOYMENT.trustedIssuers[0]} /></dd>
          </dl>
          <div className="row">
            <Button variant="line" disabled={!tunnelUp} onClick={() => void disconnect()}>Close the tunnel</Button>
          </div>
        </div>

        <div className="panel stack">
          <h2 className="h3">Stored in this browser</h2>
          <dl className="kv">
            <dt>Encrypted credential</dt>
            <dd>{sealed ? 'Yes' : 'None'}</dd>
            <dt>Redemption receipts</dt>
            <dd>{claims.length + lockedReceipts}, encrypted under the credential that made them.{lockedReceipts > 0 ? ` ${lockedReceipts} sealed until you unlock it.` : ''}</dd>
            <dt>Access capability</dt>
            <dd>{access ? <Button small onClick={() => setAccess(null)}>Discard</Button> : 'None (memory only)'}</dd>
            <dt>Issuer token</dt>
            <dd>{adminToken ? <Button small onClick={() => setAdminToken(null)}>Forget</Button> : 'None (memory only)'}</dd>
          </dl>
          {confirming ? (
            <Notice tone="error" title="Erase everything Saesame stored here?">
              The credential and every receipt are removed. Only a downloaded backup brings the credential back.
              <div className="row" style={{ marginTop: 10 }}>
                <Button small variant="danger" onClick={() => { eraseAll(); window.location.reload(); }}>Erase</Button>
                <Button small variant="line" onClick={() => setConfirming(false)}>Cancel</Button>
              </div>
            </Notice>
          ) : (
            <div className="row"><Button variant="danger" onClick={() => setConfirming(true)}>Erase local data…</Button></div>
          )}
        </div>

        <div className="panel stack">
          <h2 className="h3">Recovery</h2>
          <dl className="kv">
            <dt>Tunnel will not build</dt>
            <dd>Allow outbound WebSocket connections on port 9001, then reload. Saesame will not offer a direct connection instead.</dd>
            <dt>Requests time out</dt>
            <dd>Reload to get a new exit gateway.</dd>
            <dt>Lost passphrase</dt>
            <dd>It cannot be reset. Ask the issuer for a new invitation and have them revoke the old membership.</dd>
            <dt>New device</dt>
            <dd><Link className="textlink" prefetch={false} href="/credentials">Restore your backup file →</Link></dd>
            <dt>Closed the page mid-redemption</dt>
            <dd><Link className="textlink" prefetch={false} href="/redeem">Your receipt is kept; check or resubmit it →</Link></dd>
          </dl>
        </div>
      </div>
    </>
  );
}
