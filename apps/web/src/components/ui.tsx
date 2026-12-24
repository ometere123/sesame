'use client';
import { cloneElement, useId, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { DEPLOYMENT } from '@/lib/deployment';
import type { Explained } from '@/lib/errors';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'line' | 'danger' | 'quiet' | 'signal'; small?: boolean; busy?: boolean };

export function Button({ variant = 'quiet', small, busy, children, disabled, className = '', ...rest }: ButtonProps) {
  return (
    <button type="button" {...rest} disabled={disabled || busy} aria-busy={busy || undefined} className={`btn ${variant === 'quiet' ? '' : `btn--${variant}`} ${small ? 'btn--small' : ''} ${className}`}>
      {busy && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

/** A labelled input. The hint describes the input and is not part of its name. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactElement<{ 'aria-describedby'?: string }> }) {
  const id = useId();
  return (
    <div className="field">
      <label>
        <span>{label}</span>
        {hint ? cloneElement(children, { 'aria-describedby': id }) : children}
      </label>
      {hint && <small id={id}>{hint}</small>}
    </div>
  );
}

export function Notice({ tone = 'info', title, children }: { tone?: 'info' | 'ok' | 'warn' | 'error'; title?: string; children?: ReactNode }) {
  return (
    <div className={`notice ${tone === 'info' ? '' : `notice--${tone}`}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="notice__mark" aria-hidden="true" />
      <div>
        {title && <strong>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

export function Failure({ error }: { error: Explained | null }) {
  if (!error) return null;
  return (
    <div data-code={error.code}>
      <Notice tone="error" title={error.title}>{error.detail}</Notice>
    </div>
  );
}

export function PageHead({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <header className="pagehead">
      <span className="eyebrow">{eyebrow}</span>
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </header>
  );
}

export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h2 className="h3">{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        });
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

/** A long identifier, shortened for reading, copyable in full. */
export function Hash({ value, head = 8, tail = 6 }: { value: string; head?: number; tail?: number }) {
  const short = value.length > head + tail + 3 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;
  return (
    <span className="hash">
      <span title={value}>{short}</span>
      <CopyButton value={value} />
    </span>
  );
}

export function ExplorerLink({ kind, value, children }: { kind: 'tx' | 'address'; value: string; children?: ReactNode }) {
  return (
    <a className="textlink mono small" href={`${DEPLOYMENT.explorer}/${kind}/${value}`} target="_blank" rel="noreferrer noopener">
      {children ?? `${value.slice(0, 10)}…${value.slice(-6)}`} <span className="arrow">↗</span>
    </a>
  );
}

export function Status({ tone, children }: { tone: 'ok' | 'warn' | 'busy' | 'bad' | 'idle'; children: ReactNode }) {
  return <span className={`status status--${tone}`}>{children}</span>;
}

/** An action that asks once more before it happens, in place, saying what it will do. */
export function ConfirmButton({ label, consequence, onConfirm, busy, disabled, variant = 'line' }: { label: string; consequence: ReactNode; onConfirm(): void; busy?: boolean; disabled?: boolean; variant?: 'line' | 'danger' }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button small variant={variant} busy={busy ?? false} disabled={disabled ?? false} onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  }
  return (
    <span className="confirm" role="group" aria-label={`Confirm: ${label}`}>
      <span className="small">{consequence}</span>
      <Button small variant="danger" onClick={() => { setAsking(false); onConfirm(); }}>Confirm</Button>
      <Button small onClick={() => setAsking(false)}>Cancel</Button>
    </span>
  );
}
