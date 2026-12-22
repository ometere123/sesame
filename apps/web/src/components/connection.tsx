'use client';
import { useState, type ReactNode } from 'react';
import { useNow } from '@/lib/hooks';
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
  const { status, reconnecting, checking, connectingSince, connectMs } = useRuntime();
  if (status === 'connecting') return <Status tone="busy">{reconnecting ? 'Reconnecting' : 'Connecting'} {connectingSince ? <Elapsed since={connectingSince} /> : null}</Status>;
  if (status === 'ready') return <Status tone="ok">Connected and verified{connectMs ? ` · ${(connectMs / 1000).toFixed(1)}s` : ''}</Status>;
  if (status === 'degraded') return <Status tone={checking ? 'busy' : 'warn'}>{checking ? 'Checking the tunnel' : 'Connection degraded'}</Status>;
  if (status === 'idle') return <Status tone="idle">Not connected</Status>;
  return <Status tone="bad">Connection unavailable</Status>;
}

export function ConnectionControl() {
  const { status, checking, connect } = useRuntime();
  return (
    <>
      <span className={status === 'idle' || status === 'failed' || status === 'closed' ? 'topbar__state' : undefined}>
        <TunnelStatusLabel />
      </span>
      {status === 'idle' && <Button small variant="primary" onClick={() => void connect()}>Connect to Nym</Button>}
      {status === 'failed' && <Button small variant="primary" onClick={() => void connect()}>Retry</Button>}
      {status === 'degraded' && <Button small variant="line" busy={checking} onClick={() => void connect()}>Check again</Button>}
      {status === 'closed' && <ReloadButton />}
    </>
  );
}

/** Protected pages show their actions only once a tunnel exists. */
export function RequireTunnel({ children }: { children: ReactNode }) {
  const { status, tunnelUp, checking, reconnecting, connect, connectError, connectingSince } = useRuntime();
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
        This step talks to the gate service and to BNB testnet. Both are reached through a mixnet tunnel, or not at all. Building one takes a few seconds, sometimes longer; the first request after that is the slowest.
      </p>
      {status === 'connecting' ? (
        <div className="row">
          <Button variant="primary" busy>{reconnecting ? 'Reconnecting' : 'Building tunnel'}</Button>
          {connectingSince && <span className="muted small">Elapsed <Elapsed since={connectingSince} /></span>}
        </div>
      ) : status === 'closed' ? (
        <>
          <Notice tone={connectError ? 'error' : 'warn'} title={connectError ? 'No working tunnel, so nothing else was sent' : undefined}>
            {connectError ?? 'The tunnel was closed. Reload the page to start a new one.'}
          </Notice>
          <div className="row"><ReloadButton /></div>
        </>
      ) : (
        <div className="row">
          <Button variant="primary" onClick={() => void connect()}>{status === 'failed' ? 'Try again' : 'Connect to Nym'}</Button>
        </div>
      )}
      {status === 'failed' && (
        <Notice tone="error" title="No tunnel, so nothing was sent">
          {connectError} Check that your network allows WebSocket connections on port 9001.
        </Notice>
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
