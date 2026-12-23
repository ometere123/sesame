'use client';
import { useState, type ReactNode } from 'react';
import { useNow } from '@/lib/hooks';
import { TUNNEL_TIMING } from '@/lib/measured';
import { AUTOMATIC_RELOADS } from '@/lib/recovery';
import { useRuntime } from '@/lib/runtime';
import { Button, Notice, Status } from './ui';

function Elapsed({ since }: { since: number }) {
  const now = useNow(250);
  return <span className="mono">{Math.max(0, (now - since) / 1000).toFixed(0)}s</span>;
}

export function ReloadButton() {
  const { reconnect } = useRuntime();
  return (
    <Button small variant="line" onClick={reconnect}>
      Reload to reconnect
    </Button>
  );
}

/** The one place the tunnel state is put into words. */
export function TunnelStatusLabel() {
  const { status, reconnecting, retrying, left, checking, connectingSince, connectMs } = useRuntime();
  if (retrying) return <Status tone="busy">Trying another gateway</Status>;
  if (status === 'connecting') return <Status tone="busy">{reconnecting ? 'Reconnecting' : 'Connecting'} {connectingSince ? <Elapsed since={connectingSince} /> : null}</Status>;
  if (status === 'ready') return <Status tone="ok">Connected and verified{connectMs ? ` · ${(connectMs / 1000).toFixed(1)}s` : ''}</Status>;
  if (status === 'degraded') return <Status tone={checking ? 'busy' : 'warn'}>{checking ? 'Checking the tunnel' : 'Connection degraded'}</Status>;
  if (status === 'idle') return <Status tone="idle">Not connected</Status>;
  if (left) return <Status tone="idle">Disconnected</Status>;
  return <Status tone="bad">Connection unavailable</Status>;
}

/** Says that the page is about to reload, or that it already has, and why. */
export function RetryNotice() {
  const { retrying, reloads, status } = useRuntime();
  if (retrying) {
    return (
      <Notice tone="info" title={`Trying another gateway, ${retrying} of ${AUTOMATIC_RELOADS}`}>
        This Nym gateway did not carry anything. A page can use only one, so this page is reloading to get another. Nothing was sent by any other route.
      </Notice>
    );
  }
  if (status === 'connecting' && reloads > 0) {
    return (
      <Notice tone="info" title={`Reloaded to try another gateway, ${reloads} of ${AUTOMATIC_RELOADS}`}>
        The last one did not work. What you had done is still here.
      </Notice>
    );
  }
  return null;
}

export function ConnectionControl() {
  const { status, retrying, checking, connect } = useRuntime();
  return (
    <>
      <span className={status === 'idle' || status === 'closed' ? 'topbar__state' : undefined}>
        <TunnelStatusLabel />
      </span>
      {status === 'idle' && <Button small variant="primary" onClick={() => void connect()}>Connect to Nym</Button>}
      {status === 'degraded' && <Button small variant="line" busy={checking} onClick={() => void connect()}>Check again</Button>}
      {status === 'closed' && !retrying && <ReloadButton />}
    </>
  );
}

/** Protected pages show their actions only once a tunnel exists. */
export function RequireTunnel({ children }: { children: ReactNode }) {
  const { status, tunnelUp, checking, reconnecting, retrying, reloads, connect, connectError, connectingSince } = useRuntime();
  if (tunnelUp) {
    return (
      <>
        {status === 'degraded' && (
          <Notice tone="warn" title="Connection degraded">
            The last request got no answer through this gateway. Anything you send still goes through Nym or not at all.
            <div className="row" style={{ marginTop: 10 }}>
              <Button small variant="line" busy={checking} onClick={() => void connect()}>Check again</Button>
              <ReloadButton />
            </div>
          </Notice>
        )}
        {children}
      </>
    );
  }
  return (
    <div className="panel stack">
      <h2 className="h3">Connect to the Nym mixnet first</h2>
      <p className="muted">
        This step talks to the gate service and to BNB testnet. Both are reached through a mixnet tunnel, or not at all. {TUNNEL_TIMING} The first request after that is the slowest.
      </p>
      <RetryNotice />
      {retrying ? null : status === 'connecting' ? (
        <div className="row">
          <Button variant="primary" busy>{reconnecting ? 'Reconnecting' : 'Building tunnel'}</Button>
          {connectingSince && <span className="muted small">Elapsed <Elapsed since={connectingSince} /></span>}
        </div>
      ) : status === 'closed' ? (
        <>
          <Notice tone={connectError ? 'error' : 'warn'} title={connectError ? 'No working tunnel, so nothing else was sent' : undefined}>
            {connectError
              ? `${connectError}${reloads > 0 ? ` ${reloads + 1} gateways were tried.` : ''} If it keeps failing, check that your network allows WebSocket connections on port 9001.`
              : 'The tunnel was closed. Reload the page to start a new one.'}
          </Notice>
          <div className="row"><ReloadButton /></div>
        </>
      ) : (
        <div className="row">
          <Button variant="primary" onClick={() => void connect()}>Connect to Nym</Button>
        </div>
      )}
    </div>
  );
}

export function TraceDrawer() {
  const { trace, clearTrace } = useRuntime();
  const [open, setOpen] = useState(false);
  const running = trace.some((t) => t.phase === 'start');
  return (
    <>
      <Button small variant="line" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {running && <span className="spinner" aria-hidden="true" />} Requests ({trace.length})
      </Button>
      {open && (
        <aside className="drawer" aria-label="Protected request trace">
          <header>
            <h2 className="h4">Sent through Nym in this tab</h2>
            <div className="row">
              <Button small onClick={clearTrace}>Clear</Button>
              <Button small onClick={() => setOpen(false)}>Close</Button>
            </div>
          </header>
          <div>
            {trace.length === 0 ? (
              <p className="muted small">No protected requests yet. Each one appears here with its flow number and timing. Paths, identifiers and proofs are never recorded.</p>
            ) : (
              <ul className="trace">
                {trace.map((t) => (
                  <li key={t.id}>
                    <span className="flow">{t.flow}</span>
                    <span>{t.label}{t.code ? <span className="mono small" style={{ color: 'var(--error)' }}> {t.code}</span> : null}</span>
                    <span className="mono small muted">{t.phase === 'start' ? '…' : `${((t.ms ?? 0) / 1000).toFixed(2)}s`}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      )}
    </>
  );
}
