'use client';
import Link from 'next/link';
import { useState } from 'react';
import { TunnelStatusLabel } from '@/components/connection';
import { Button, ExplorerLink, Notice, PageHead } from '@/components/ui';
import { DEPLOYMENT } from '@/lib/deployment';
import { useRuntime } from '@/lib/runtime';
import { eraseAll } from '@/lib/storage';

export function Settings() {
  const { tunnelUp, disconnect, secret, claims, lockedReceipts, sealed, joined, access, setAccess, account, signOut, names } = useRuntime();
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <PageHead eyebrow="Settings" title="This browser">
        What is configured, what is stored here, and how to get back in when something goes wrong.
      </PageHead>
      <div className="stack" style={{ maxWidth: 760 }}>
        <div className="panel stack">
          <h2 className="h3">Network</h2>
          <dl className="kv">
            <dt>Nym</dt>
            <dd><TunnelStatusLabel /></dd>
            <dt>Service</dt>
            <dd className="mono small">{DEPLOYMENT.apiUrl}</dd>
            <dt>BNB testnet</dt>
            <dd className="mono small">{DEPLOYMENT.rpcUrl}</dd>
            <dt>Contract for groups</dt>
            <dd><ExplorerLink kind="address" value={DEPLOYMENT.contracts.registry} /></dd>
            <dt>Contract for tickets</dt>
            <dd><ExplorerLink kind="address" value={DEPLOYMENT.contracts.actionGate} /></dd>
            <dt>Signs the groups</dt>
            <dd><ExplorerLink kind="address" value={DEPLOYMENT.trustedIssuers[0]} /></dd>
          </dl>
          <div className="row">
            <Button variant="line" disabled={!tunnelUp} onClick={() => void disconnect()}>Disconnect</Button>
          </div>
        </div>

        <div className="panel stack">
          <h2 className="h3">Stored in this browser</h2>
          <dl className="kv">
            <dt>Your card</dt>
            <dd>{sealed ? 'Yes, encrypted' : 'None'}</dd>
            <dt>Your tickets</dt>
            <dd>{claims.length + lockedReceipts}, encrypted for the card that claimed them.{lockedReceipts > 0 ? ` ${lockedReceipts} locked until you unlock it.` : ''}</dd>
            <dt>Groups you joined</dt>
            <dd>{secret ? `${joined.length}, encrypted for your card` : 'Unlock your card to see them'}</dd>
            <dt>Private names</dt>
            <dd>{account ? (names.exists ? 'Yes, encrypted' : 'None') : 'Sign in as an organiser to see them'}</dd>
            <dt>Open access</dt>
            <dd>{access ? <Button small onClick={() => setAccess(null)}>Discard</Button> : 'None (memory only)'}</dd>
            <dt>Access key</dt>
            <dd>{account ? <Button small onClick={signOut}>Sign out</Button> : 'None (memory only)'}</dd>
          </dl>
          {confirming ? (
            <Notice tone="error" title="Erase everything Saesame stored here?">
              Your card, tickets, groups and private names are removed. Only downloaded backups bring the card and the names back.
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
          <h2 className="h3">When something goes wrong</h2>
          <dl className="kv">
            <dt>Nym will not connect</dt>
            <dd>Allow outbound WebSocket connections on port 9001, then reload. Saesame will not offer a direct connection instead.</dd>
            <dt>Requests time out</dt>
            <dd>Reload the page to take another way through Nym.</dd>
            <dt>Lost passphrase</dt>
            <dd>It cannot be reset. Ask the organiser for a new invitation and to remove the old card.</dd>
            <dt>New device</dt>
            <dd><Link className="textlink" prefetch={false} href="/credentials">Restore your backup file →</Link></dd>
            <dt>Closed the page during a claim</dt>
            <dd><Link className="textlink" prefetch={false} href="/redeem">Your ticket is kept: see how it went, or send it again →</Link></dd>
          </dl>
        </div>
      </div>
    </>
  );
}
