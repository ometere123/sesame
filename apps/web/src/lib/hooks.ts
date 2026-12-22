'use client';
import { useCallback, useEffect, useState } from 'react';
import { explain, type Explained } from './errors';

/** Identifiers travel in the URL fragment, which browsers never send to the web host. */
export function useFragmentGate(): [string, (value: string) => void] {
  const [gate, setGate] = useState('');
  useEffect(() => {
    const sync = () => {
      const value = new URLSearchParams(window.location.hash.slice(1)).get('gate');
      if (value) setGate(value);
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  return [gate, setGate];
}

export const isGateId = (value: string): value is `0x${string}` => /^0x[0-9a-f]{64}$/.test(value);

/** One async action with its busy state and explained error. */
export function useTask<A extends unknown[]>(work: (...args: A) => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Explained | null>(null);
  const run = useCallback(
    async (...args: A) => {
      setBusy(true);
      setError(null);
      try {
        await work(...args);
      } catch (cause) {
        setError(explain(cause));
      } finally {
        setBusy(false);
      }
    },
    [work]
  );
  return { run, busy, error, clear: () => setError(null) };
}

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
