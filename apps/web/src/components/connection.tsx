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
  return (
    <Button small variant="line" onClick={() => window.location.reload()}>
      Reload to reconnect
    </Button>
  );
}

export function ConnectionControl() {
  const { status, connect, connectError, connectingSince, connectMs } = useRuntime();
  if (status === 'ready') return <Status tone="ok">Nym tunnel ready{connectMs ? ` · ${(connectMs / 1000).toFixed(1)}s` : ''}</Status>;
  if (status === 'connecting') return <Status tone="busy">Building mixnet tunnel {connectingSince ? <Elapsed since={connectingSince} /> : null}</Status>;
  if (status === 'closed') {
    return (
      <>
        <span className="topbar__state"><Status tone={connectError ? 'bad' : 'idle'}>{connectError ? 'Tunnel failed' : 'Tunnel closed'}</Status></span>
        <ReloadButton />
      </>
    );
  }
  return (
    <>
      <span className="topbar__state"><Status tone={status === 'failed' ? 'bad' : 'idle'}>{status === 'failed' ? 'Tunnel failed' : 'Not connected'}</Status></span>
      <Button small variant="primary" onClick={() => void connect()}>
        {status === 'failed' ? 'Retry' : 'Connect to Nym'}
      </Button>
    </>
  );
}

/** Protected pages show their actions only once a tunnel exists. */
export function RequireTunnel({ children }: { children: ReactNode }) {
  const { status, connect, connectError, connectingSince } = useRuntime();
  if (status === 'ready') return <>{children}</>;
  return (
    <div className="panel stack">
      <h2 className="h3">Connect to the Nym mixnet first</h2>
      <p className="muted">
        This step talks to the gate service and to BNB testnet. Both are reached through a mixnet tunnel, or not at all. Building one takes a few seconds, sometimes longer; the first request after that is the slowest.
      </p>
      {status === 'connecting' ? (
        <div className="row">
          <Button variant="primary" busy>Building tunnel</Button>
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
