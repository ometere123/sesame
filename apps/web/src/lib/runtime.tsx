'use client';
/**
 * Browser-only state for the whole console: one Nym tunnel, the unlocked credential, the current
 * capability and the trace of protected requests. The SDK is imported lazily, so nothing that can
 * open the mixnet or generate a proof is evaluated during server rendering.
 */
import type { Access, Claim, IssuerAccount, IssuerClient, SaesameClient, SealedCredential, StepEvent, TunnelStatus } from '@saesame/sdk';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEPLOYMENT } from './deployment';
import { useNameBook } from './name-book';
import { arrivedByReload, askNextPage, takeAutomaticReload } from './recovery';
import {
  dropLegacyClaims, readBackedUp, readJoined, readLegacyClaims, readSealed, readSealedReceipts, writeBackedUp, writeJoined, writeSealed, writeSealedReceipts,
  type JoinedGroup, type StoredClaim
} from './storage';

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

/** Long enough to read why the page is about to reload. */
const RELOAD_NOTICE_MS = 2500;

/** `retrying` means this page is about to be replaced by one that tries another gateway. */
export type ConnectOutcome = 'ready' | 'retrying' | 'failed';

function useRuntimeValue() {
  const [status, setStatus] = useState<TunnelStatus>('idle');
  const [connectingSince, setConnectingSince] = useState<number | null>(null);
  const [connectMs, setConnectMs] = useState<number | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [trace, setTrace] = useState<TraceEntry[]>([]);
  const [secret, setSecret] = useState<Uint8Array | null>(null);
  /** The unlocked card is one of the public demo cards. */
  const [borrowed, setBorrowed] = useState(false);
  const [joined, setJoined] = useState<JoinedGroup[]>([]);
  const [backedUp, setBackedUp] = useState<string | null>(null);
  const [sealed, setSealed] = useState<SealedCredential | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [claims, setClaims] = useState<StoredClaim[]>([]);
  const [lockedReceipts, setLockedReceipts] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);
  /** The automatic reload about to happen: 1 or 2. */
  const [retrying, setRetrying] = useState<number | null>(null);
  /** Automatic reloads that led to this page. */
  const [reloads, setReloads] = useState(0);
  /** This page was opened by a reload that asked it to connect. */
  const [arrived, setArrived] = useState(false);
  /** The person closed the tunnel, as opposed to it failing. */
  const [left, setLeft] = useState(false);
  const [checking, setChecking] = useState(false);
  /** Who is signed in to organise, and with which key. Both live in this tab's memory only. */
  const [session, setSession] = useState<{ key: string; account: IssuerAccount } | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const loaded = useRef<Promise<Loaded> | null>(null);
  const sequence = useRef(0);

  useEffect(() => {
    setSealed(readSealed());
    setBackedUp(readBackedUp());
    setHydrated(true);
  }, []);

  // Receipts are readable only while their credential is unlocked. `mine` holds those in clear, in
  // memory; `others` stays sealed. Every change runs in turn, so two writes cannot lose a ticket.
  const secretRef = useRef<Uint8Array | null>(null);
  const mine = useRef<StoredClaim[]>([]);
  const others = useRef<ReturnType<typeof readSealedReceipts>>([]);
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const next = turn.current.then(work, work);
    turn.current = next.catch(() => {});
    return next;
  }, []);

  const writeReceipts = useCallback(async (owner: Uint8Array) => {
    const { sealRecord } = await import('@saesame/sdk');
    const own = await Promise.all(mine.current.map((entry) => sealRecord(owner, entry)));
    writeSealedReceipts([...own, ...others.current]);
    setClaims([...mine.current]);
  }, []);

  useEffect(() => {
    secretRef.current = secret;
    if (!hydrated) return;
    void inTurn(async () => {
      mine.current = [];
      others.current = [];
      const records = readSealedReceipts();
      let legacy = readLegacyClaims();
      if (secret) {
        const sdk = await import('@saesame/sdk');
        for (const record of records) {
          try {
            mine.current.push(await sdk.openRecord<StoredClaim>(secret, record));
          } catch {
            others.current.push(record);
          }
        }
        // Plain-text receipts are only moved under the holder's own credential, never a shared demo one.
        if (legacy.length && readSealed()?.commitment === sdk.commitmentOf(secret).toString()) {
          mine.current.push(...legacy);
          await writeReceipts(secret);
          dropLegacyClaims();
          legacy = [];
        }
      } else {
        others.current = records;
      }
      mine.current.sort((a, b) => b.createdAt - a.createdAt);
      setClaims([...mine.current]);
      setLockedReceipts(others.current.length + legacy.length);
    });
  }, [secret, hydrated, inTurn, writeReceipts]);

  useEffect(() => {
    let stale = false;
    setJoined([]);
    if (secret && hydrated) {
      void import('@saesame/sdk').then(async (sdk) => {
        const owner = sdk.commitmentOf(secret).toString();
        const mine = await Promise.all(readJoined().filter((r) => r.owner === owner).map((r) => sdk.openRecord<JoinedGroup>(secret, r).catch(() => null)));
        if (!stale) setJoined(mine.filter((g) => g !== null));
      });
    }
    return () => {
      stale = true;
    };
  }, [secret, hydrated]);

  /** Remembers a group under the unlocked card, or forgets it. */
  const keepJoined = useCallback(
    (gateId: string, entry: JoinedGroup | null) =>
      inTurn(async () => {
        const owner = secretRef.current;
        if (!owner) return;
        const { commitmentOf, openRecord, sealRecord } = await import('@saesame/sdk');
        const number = commitmentOf(owner).toString();
        const records = readJoined();
        const mine = (await Promise.all(records.filter((r) => r.owner === number).map((r) => openRecord<JoinedGroup>(owner, r).catch(() => null)))).filter((g) => g !== null);
        const next = [...(entry ? [entry] : []), ...mine.filter((g) => g.gateId !== gateId)];
        writeJoined([...(await Promise.all(next.map((g) => sealRecord(owner, g)))), ...records.filter((r) => r.owner !== number)]);
        if (secretRef.current === owner) setJoined(next);
      }),
    [inTurn]
  );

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
    if (!loaded.current) return;
    const { status: now } = (await loaded.current).transport;
    // A failed or dropped tunnel cannot be rebuilt in this page, so it is offered as a reload.
    setStatus(now === 'failed' ? 'closed' : now);
  }, []);

  const reloadsUsed = useRef(0);

  /** Reloads to try another gateway, unless both automatic tries are spent. */
  const retryByReload = useCallback((): boolean => {
    const next = takeAutomaticReload(window.sessionStorage, reloadsUsed.current);
    if (next === null) return false;
    setRetrying(next);
    setTimeout(() => window.location.reload(), RELOAD_NOTICE_MS);
    return true;
  }, []);

  const build = useCallback(async (): Promise<ConnectOutcome> => {
    setConnectError(null);
    const recheck = (await loaded.current)?.transport.status === 'degraded';
    // Rechecking a degraded tunnel keeps the page as it is; building one does not.
    if (recheck) setChecking(true);
    else setStatus('connecting');
    const started = Date.now();
    setConnectingSince(started);
    try {
      const { client } = await load();
      await client.connect();
      if (!recheck) setConnectMs(Date.now() - started);
      setStatus('ready');
      return 'ready';
    } catch (error) {
      setConnectError((error as Error).message);
      // One page builds one tunnel: after a failure only a reload gets another gateway.
      const usable = (await loaded.current)?.transport.status === 'degraded';
      setStatus(usable ? 'degraded' : 'closed');
      return !usable && retryByReload() ? 'retrying' : 'failed';
    } finally {
      setChecking(false);
      setReconnecting(false);
      setConnectingSince(null);
    }
  }, [load, retryByReload]);

  /** Pressed by a person, so the automatic tries start again from zero. */
  const connect = useCallback(() => {
    reloadsUsed.current = 0;
    setReloads(0);
    return build();
  }, [build]);

  // A page opened by a reload builds the next tunnel by itself.
  useEffect(() => {
    const before = arrivedByReload(window.sessionStorage);
    if (!before) return;
    reloadsUsed.current = before.used;
    setReloads(before.used);
    setArrived(true);
    setReconnecting(true);
    void build();
  }, [build]);

  const reconnect = useCallback(() => {
    askNextPage(window.sessionStorage, 0);
    window.location.reload();
  }, []);

  const disconnect = useCallback(async () => {
    if (!loaded.current) return;
    await (await loaded.current).client.disconnect();
    setAccess(null);
    setLeft(true);
    setStatus('closed');
  }, []);

  /**
   * Loads the Nym client code and the circuit files as a page that can prove opens. Connecting then
   * starts at once, and asking the site for the files does not say when a member proves. Nothing
   * reaches the Nym network until someone connects.
   */
  const prepare = useCallback(() => {
    void load()
      .then(({ client }) => client.prepare())
      .catch(() => {});
  }, [load]);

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

  const issuerWith = useCallback(
    async <T,>(key: string, work: (issuer: IssuerClient) => Promise<T>): Promise<T> => {
      const [{ transport }, sdk] = await Promise.all([load(), import('@saesame/sdk')]);
      try {
        return await work(sdk.createIssuerClient({ transport, apiUrl: DEPLOYMENT.apiUrl, adminToken: key }));
      } finally {
        await syncStatus();
      }
    },
    [load, syncStatus]
  );

  /** Asks the service whose key this is. Nothing is kept unless it knows the key. */
  const signIn = useCallback(async (key: string) => setSession({ key, account: await issuerWith(key, (issuer) => issuer.getAccount()) }), [issuerWith]);
  const signOut = useCallback(() => setSession(null), []);

  const withIssuer = useCallback(
    async <T,>(work: (issuer: IssuerClient) => Promise<T>): Promise<T> => {
      if (!session) throw new Error('Sign in first.');
      return issuerWith(session.key, work);
    },
    [session, issuerWith]
  );
  const names = useNameBook(session?.account.id ?? null);

  const credential = useMemo(
    () => ({
      async create(passphrase: string) {
        const sdk = await import('@saesame/sdk');
        const next = sdk.newHolderSecret();
        const box = await sdk.sealCredential(next, passphrase);
        writeSealed(box);
        setSealed(box);
        setSecret(next);
        setBorrowed(false);
        setAccess(null);
        return box;
      },
      /** The encrypted file, as text. Taking it counts as having a backup. */
      backup(): string {
        const box = readSealed();
        if (!box) throw new Error('There is no saved card on this device.');
        writeBackedUp(box.commitment);
        setBackedUp(box.commitment);
        return JSON.stringify(box, null, 2);
      },
      async unlock(passphrase: string) {
        const box = readSealed();
        if (!box) throw new Error('There is no saved card on this device.');
        const sdk = await import('@saesame/sdk');
        setSecret(await sdk.openCredential(box, passphrase));
        setBorrowed(false);
      },
      async importBackup(text: string, passphrase: string) {
        const sdk = await import('@saesame/sdk');
        const next = await sdk.openCredential(text, passphrase);
        const box = JSON.parse(text) as SealedCredential;
        writeSealed(box);
        setSealed(box);
        setSecret(next);
        setBorrowed(false);
        writeBackedUp(box.commitment);
        setBackedUp(box.commitment);
        setAccess(null);
      },
      /** A shared, fictional demo member. Held in memory only and never written to this device. */
      async useDemo(secretHex: string) {
        setSecret(Uint8Array.from(secretHex.match(/../g) ?? [], (b) => parseInt(b, 16)));
        setBorrowed(true);
        setAccess(null);
      },
      lock() {
        setSecret(null);
        setAccess(null);
      },
      remove() {
        writeSealed(null);
        writeBackedUp(null);
        setSealed(null);
        setBackedUp(null);
        setSecret(null);
        setAccess(null);
      }
    }),
    []
  );

  const receipts = useMemo(() => {
    const change = (edit: (entries: StoredClaim[]) => StoredClaim[]) =>
      inTurn(async () => {
        const owner = secretRef.current;
        if (!owner) return;
        mine.current = edit(mine.current).slice(0, 50);
        await writeReceipts(owner);
      });
    return {
      /** Resolves once the receipt is on disk, sealed. */
      save: (entry: StoredClaim) => change((all) => [entry, ...all.filter((c) => c.claim.statusToken !== entry.claim.statusToken)]),
      update: (statusToken: string, patch: Partial<StoredClaim> & { claim?: Claim }) =>
        change((all) => all.map((c) => (c.claim.statusToken === statusToken ? { ...c, ...patch } : c))),
      remove: (statusToken: string) => change((all) => all.filter((c) => c.claim.statusToken !== statusToken))
    };
  }, [inTurn, writeReceipts]);

  return {
    status, tunnelUp: status === 'ready' || status === 'degraded', connectingSince, connectMs, connectError, connect, disconnect, reconnect, reconnecting, retrying, reloads, arrivedByReload: arrived, retryByReload, left, checking,
    withClient, withIssuer, protectedCall, prepare,
    trace, clearTrace: () => setTrace([]),
    hydrated, secret, sealed, borrowed, credential,
    hasBackup: sealed !== null && backedUp === sealed.commitment,
    joined, keepJoined,
    access, setAccess,
    claims, lockedReceipts, receipts,
    account: session?.account ?? null, signIn, signOut, names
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
