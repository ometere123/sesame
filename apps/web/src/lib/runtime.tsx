'use client';
/**
 * Browser-only state for the whole console: one Nym tunnel, the unlocked credential, the current
 * capability and the trace of protected requests. The SDK is imported lazily, so nothing that can
 * open the mixnet or generate a proof is evaluated during server rendering.
 */
import type { Access, Claim, IssuerClient, SaesameClient, SealedCredential, StepEvent, TunnelStatus } from '@saesame/sdk';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEPLOYMENT } from './deployment';
import { readClaims, readSealed, writeClaims, writeSealed, type StoredClaim } from './storage';

export interface TraceEntry extends StepEvent {
  id: number;
  at: number;
}

interface Loaded {
  client: SaesameClient;
  transport: import('@saesame/sdk').PrivacyTransport;
}

async function artifactBytes(name: string): Promise<Uint8Array> {
  // Static, identical for every visitor and pinned by hash inside the SDK. Served by the frontend
  // host, not through Nym; listed as an unprotected flow on the routing page.
  // eslint-disable-next-line no-restricted-globals
  const response = await fetch(`/artifacts/${name}`);
  if (!response.ok) throw new Error('Could not load the proving circuit.');
  return new Uint8Array(await response.arrayBuffer());
}

function useRuntimeValue() {
  const [status, setStatus] = useState<TunnelStatus>('idle');
  const [connectingSince, setConnectingSince] = useState<number | null>(null);
  const [connectMs, setConnectMs] = useState<number | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [trace, setTrace] = useState<TraceEntry[]>([]);
  const [secret, setSecret] = useState<Uint8Array | null>(null);
  const [sealed, setSealed] = useState<SealedCredential | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [claims, setClaims] = useState<StoredClaim[]>([]);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const loaded = useRef<Promise<Loaded> | null>(null);
  const sequence = useRef(0);

  useEffect(() => {
    setSealed(readSealed());
    setClaims(readClaims());
    setHydrated(true);
  }, []);

  const record = useCallback((event: StepEvent) => {
    setTrace((entries) => {
      if (event.phase !== 'start') {
        const index = entries.findIndex((e) => e.phase === 'start' && e.flow === event.flow && e.label === event.label);
        if (index >= 0) return entries.map((e, i) => (i === index ? { ...e, ...event } : e));
      }
      return [{ ...event, id: ++sequence.current, at: Date.now() }, ...entries].slice(0, 40);
    });
  }, []);

  const load = useCallback((): Promise<Loaded> => {
    loaded.current ??= import('@saesame/sdk').then((sdk) => {
      const transport = sdk.createPrivacyTransport({
        allowedOrigins: [new URL(DEPLOYMENT.apiUrl).origin, new URL(DEPLOYMENT.rpcUrl).origin],
        probeUrl: `${DEPLOYMENT.apiUrl}/v1/health`
      });
      const client = sdk.createSaesameClient({
        transport,
        apiUrl: DEPLOYMENT.apiUrl,
        rpcUrl: DEPLOYMENT.rpcUrl,
        contracts: { registry: DEPLOYMENT.contracts.registry, actionGate: DEPLOYMENT.contracts.actionGate },
        audience: window.location.origin,
        trustedIssuers: DEPLOYMENT.trustedIssuers,
        loadArtifacts: async () => ({ wasm: await artifactBytes('semaphore-10.wasm'), zkey: await artifactBytes('semaphore-10.zkey') }),
        onStep: record
      });
      return { client, transport };
    });
    return loaded.current;
  }, [record]);

  const syncStatus = useCallback(async () => {
    if (loaded.current) setStatus((await loaded.current).transport.status);
  }, []);

  const connect = useCallback(async () => {
    setConnectError(null);
    setStatus('connecting');
    const started = Date.now();
    setConnectingSince(started);
    try {
      const { client } = await load();
      await client.connect();
      setConnectMs(Date.now() - started);
      setStatus('ready');
    } catch (error) {
      setConnectError((error as Error).message);
      // A tunnel that carried nothing is closed: only a reload gets another gateway.
      setStatus((await loaded.current)?.transport.status === 'closed' ? 'closed' : 'failed');
    } finally {
      setConnectingSince(null);
    }
  }, [load]);

  const disconnect = useCallback(async () => {
    if (!loaded.current) return;
    await (await loaded.current).client.disconnect();
    setAccess(null);
    setStatus('closed');
  }, []);

  /** Runs one protected operation and keeps the shown tunnel state truthful afterwards. */
  const withClient = useCallback(
    async <T,>(work: (client: SaesameClient) => Promise<T>): Promise<T> => {
      const { client } = await load();
      try {
        return await work(client);
      } finally {
        await syncStatus();
      }
    },
    [load, syncStatus]
  );

  /** A protected request the SDK has no method for, recorded in the same trace. */
  const protectedCall = useCallback(
    async <T,>(flow: StepEvent['flow'], label: string, work: (transport: Loaded['transport']) => Promise<T>): Promise<T> => {
      const { transport } = await load();
      const started = Date.now();
      record({ flow, label, phase: 'start' });
      try {
        const result = await work(transport);
        record({ flow, label, phase: 'done', ms: Date.now() - started });
        return result;
      } catch (error) {
        record({ flow, label, phase: 'failed', ms: Date.now() - started, code: (error as { code?: string }).code ?? 'INTERNAL' });
        throw error;
      } finally {
        await syncStatus();
      }
    },
    [load, record, syncStatus]
  );

  const withIssuer = useCallback(
    async <T,>(work: (issuer: IssuerClient) => Promise<T>): Promise<T> => {
      if (!adminToken) throw new Error('Enter the issuer token first.');
      const [{ transport }, sdk] = await Promise.all([load(), import('@saesame/sdk')]);
      try {
        return await work(sdk.createIssuerClient({ transport, apiUrl: DEPLOYMENT.apiUrl, adminToken }));
      } finally {
        await syncStatus();
      }
    },
    [adminToken, load, syncStatus]
  );

  const credential = useMemo(
    () => ({
      async create(passphrase: string) {
        const sdk = await import('@saesame/sdk');
        const next = sdk.newHolderSecret();
        const box = await sdk.sealCredential(next, passphrase);
        writeSealed(box);
        setSealed(box);
        setSecret(next);
        setAccess(null);
        return box;
      },
      async unlock(passphrase: string) {
        const box = readSealed();
        if (!box) throw new Error('There is no saved credential on this device.');
        const sdk = await import('@saesame/sdk');
        setSecret(await sdk.openCredential(box, passphrase));
      },
      async importBackup(text: string, passphrase: string) {
        const sdk = await import('@saesame/sdk');
        const next = await sdk.openCredential(text, passphrase);
        const box = JSON.parse(text) as SealedCredential;
        writeSealed(box);
        setSealed(box);
        setSecret(next);
        setAccess(null);
      },
      /** A shared, fictional demo member. Held in memory only and never written to this device. */
      async useDemo(secretHex: string) {
        setSecret(Uint8Array.from(secretHex.match(/../g) ?? [], (b) => parseInt(b, 16)));
        setAccess(null);
      },
      lock() {
        setSecret(null);
        setAccess(null);
      },
      remove() {
        writeSealed(null);
        setSealed(null);
        setSecret(null);
        setAccess(null);
      }
    }),
    []
  );

  const receipts = useMemo(
    () => ({
      save(entry: StoredClaim) {
        const next = [entry, ...readClaims().filter((c) => c.claim.statusToken !== entry.claim.statusToken)];
        writeClaims(next);
        setClaims(next);
      },
      update(statusToken: string, patch: Partial<StoredClaim> & { claim?: Claim }) {
        const next = readClaims().map((c) => (c.claim.statusToken === statusToken ? { ...c, ...patch } : c));
        writeClaims(next);
        setClaims(next);
      },
      remove(statusToken: string) {
        const next = readClaims().filter((c) => c.claim.statusToken !== statusToken);
        writeClaims(next);
        setClaims(next);
      },
      clear() {
        writeClaims([]);
        setClaims([]);
      }
    }),
    []
  );

  return {
    status, connectingSince, connectMs, connectError, connect, disconnect,
    withClient, withIssuer, protectedCall,
    trace, clearTrace: () => setTrace([]),
    hydrated, secret, sealed, credential,
    access, setAccess,
    claims, receipts,
    adminToken, setAdminToken
  };
}

export type Runtime = ReturnType<typeof useRuntimeValue>;
const RuntimeContext = createContext<Runtime | null>(null);

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const value = useRuntimeValue();
  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>;
}

export function useRuntime(): Runtime {
  const value = useContext(RuntimeContext);
  if (!value) throw new Error('RuntimeProvider is missing');
  return value;
}
