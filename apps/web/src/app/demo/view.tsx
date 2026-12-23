'use client';
/**
 * The guided demo. Every button performs the real operation; a step passes only if the expected
 * thing actually happened, including the refusals. A refusal that does not happen is shown as a
 * defect.
 */
import type { Access, Claim, ClaimStage } from '@saesame/sdk';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Brand } from '@/components/brand';
import { ClaimProgress } from '@/components/claim-progress';
import { ThemeToggle } from '@/components/theme';
import { ConnectionControl, ReloadButton, RetryNotice, TraceDrawer } from '@/components/connection';
import { Button, ExplorerLink, Hash, Notice } from '@/components/ui';
import { createDemo, demoStatus, revokeDemo, type DemoOperation, type DemoSession } from '@/lib/demo-session';
import { DEPLOYMENT } from '@/lib/deployment';
import { operationLabel } from '@/components/operations';
import { attemptDirect } from '@/lib/direct';
import { explain } from '@/lib/errors';
import { useNow } from '@/lib/hooks';
import { DEMO_TIMING } from '@/lib/measured';
import { useRuntime } from '@/lib/runtime';
import { dateAndTime, withoutTitle } from '@/lib/text';
import { EarlierClaim, rememberClaim, type LastClaim } from './last-claim';
import { SharedGate } from './shared-gate';

type StepId = 'connect' | 'session' | 'prove' | 'read' | 'redeem' | 'replay' | 'outsider' | 'revoke' | 'after' | 'direct' | 'disconnect';

interface Result {
  ok: boolean;
  summary: string;
  code?: string;
  txHash?: string;
  ms: number;
  at: string;
}

interface Saved {
  secret: string;
  token: string;
  session: DemoSession;
  claim?: Claim;
  results: Partial<Record<StepId, Result>>;
}

const STORE = 'saesame.demo.v1';
/** The secret and token of a session being created, so a retry asks for the same one. */
const PENDING = 'saesame.demo.pending';
/** A reviewer's pass, kept for this tab until the service has used it. */
const PASS = 'saesame.demo.pass';
/** Set while every step runs by itself, so that a reload for another gateway carries on. */
const RUNNING_ALL = 'saesame.demo.all';

/**
 * A pass arrives in the link's fragment, which browsers never send to a server. It is moved out of
 * the address bar at once, and travels only inside the request that uses it, through the mixnet.
 */
function takePass(): boolean {
  const found = /^#pass=([A-Za-z0-9_-]{43})$/.exec(window.location.hash);
  if (found) {
    window.sessionStorage.setItem(PASS, found[1]!);
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  return window.sessionStorage.getItem(PASS) !== null;
}
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (value: string) => Uint8Array.from(value.match(/../g) ?? [], (b) => parseInt(b, 16));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const codeOf = (error: unknown) => (error as { code?: string }).code ?? 'INTERNAL';

const STEPS: Array<{ id: StepId; title: string; about: string; button: string; needs: StepId[] }> = [
  { id: 'connect', title: 'Connect through Nym', about: 'Builds a mixnet tunnel in this tab. Everything that follows goes through it, or is not sent.', button: 'Connect', needs: [] },
  { id: 'session', title: 'Get a member credential and a gate', about: 'Your browser makes a secret. A gate is created on BNB testnet with that member among nineteen fictional ones. It is yours alone.', button: 'Create my demo', needs: ['connect'] },
  { id: 'prove', title: 'Prove you are a member', about: 'A zero-knowledge proof is built here, then checked by the verifier contract. It says someone in the group is asking, not who.', button: 'Prove', needs: ['session'] },
  { id: 'read', title: 'Open the protected content', about: 'The five-minute grant opens a note that is not reachable without it.', button: 'Open', needs: ['prove'] },
  { id: 'redeem', title: 'Redeem a one-use ticket on chain', about: 'A relayer submits your proof to BNB testnet. You need no wallet and pay no gas.', button: 'Redeem', needs: ['session'] },
  { id: 'replay', title: 'Try to redeem a second time', about: 'A new ticket with the same credential. It must be refused.', button: 'Try again', needs: ['redeem'] },
  { id: 'outsider', title: 'Try a credential that is not a member', about: 'A fresh secret that no one admitted. It must get nothing.', button: 'Try an outsider', needs: ['session'] },
  { id: 'revoke', title: 'Revoke your own membership', about: 'You act as the issuer for your own member only: the group changes and a new root is published on chain.', button: 'Revoke me', needs: ['prove'] },
  { id: 'after', title: 'Use the old access again', about: 'The grant you held before revocation, and a new proof. Both must be refused.', button: 'Try both', needs: ['revoke'] },
  { id: 'direct', title: 'Try to skip the mixnet', about: 'The page asks your browser to contact the service directly. The browser must refuse.', button: 'Attempt it', needs: ['session'] },
  { id: 'disconnect', title: 'Disconnect Nym and try anyway', about: 'With the tunnel gone, a protected read must fail rather than fall back.', button: 'Disconnect', needs: ['session'] }
];

function Elapsed({ since }: { since: number }) {
  const now = useNow(500);
  return <span className="mono small muted">{Math.max(0, Math.round((now - since) / 1000))}s</span>;
}

function load(): Saved | null {
  try {
    const value = window.sessionStorage.getItem(STORE);
    const saved = value ? (JSON.parse(value) as Saved) : null;
    return saved && saved.session.expiresAt * 1000 > Date.now() ? saved : null;
  } catch {
    return null;
  }
}

export function Demo() {
  const { status, tunnelUp, connect, connectError, connectMs, disconnect, left, arrivedByReload, retrying, retryByReload, withClient, protectedCall, trace, prepare } = useRuntime();
  useEffect(prepare, [prepare]);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [results, setResults] = useState<Partial<Record<StepId, Result>>>({});
  const [running, setRunning] = useState<{ id: StepId; since: number; note: string } | null>(null);
  const [operations, setOperations] = useState<DemoOperation[]>([]);
  const [note, setNote] = useState<{ title: string; body: string } | null>(null);
  const [stage, setStage] = useState<ClaimStage | null>(null);
  const [reviewer, setReviewer] = useState(false);
  const [all, setAll] = useState(false);
  const savedRef = useRef<Saved | null>(null);
  const access = useRef<Access | null>(null);

  const persist = useCallback((next: Saved | null) => {
    savedRef.current = next;
    setSaved(next);
    if (next) window.sessionStorage.setItem(STORE, JSON.stringify(next));
    else window.sessionStorage.removeItem(STORE);
  }, []);

  useEffect(() => {
    setReviewer(takePass());
    const restored = load();
    if (restored) {
      // A finished demo stays finished. Otherwise the tunnel, which does not survive a reload, has
      // to be built again before anything else, and closed again at the end.
      const { connect: _gone, disconnect: _closed, ...rest } = restored.results;
      const kept = STEPS.every((s) => restored.results[s.id]?.ok) ? restored.results : rest;
      persist({ ...restored, results: kept });
      setResults(kept);
    }
  }, [persist]);

  const record = useCallback(
    (id: StepId, result: Omit<Result, 'at'>) => {
      const entry: Result = { ...result, at: new Date().toISOString() };
      setResults((current) => ({ ...current, [id]: entry }));
      const current = savedRef.current;
      if (current) persist({ ...current, results: { ...current.results, [id]: entry } });
    },
    [persist]
  );

  // However the tunnel came up (this step, the button in the header, or by itself after a reload),
  // it is what the first step asks for.
  const connected = results.connect?.ok === true;
  const connecting = running?.id === 'connect';
  useEffect(() => {
    if (status === 'ready' && !connected && !connecting) record('connect', { ok: true, summary: 'Tunnel ready.', ms: connectMs ?? 0 });
  }, [status, connected, connecting, connectMs, record]);

  // A tunnel that drops in the middle is replaced the same way as one that never came up.
  const session = saved !== null;
  useEffect(() => {
    if (status === 'closed' && !left && !connectError && !retrying && session) retryByReload();
  }, [status, left, connectError, retrying, session, retryByReload]);

  const progress = useCallback((text: string) => setRunning((current) => (current ? { ...current, note: text } : current)), []);

  const checkSession = useCallback(async () => {
    const current = savedRef.current!;
    const view = await protectedCall('F2', 'Check the demo session', (t) => demoStatus(t, current.session.sessionId, current.token));
    setOperations(view.operations);
    return view;
  }, [protectedCall]);

  /** Waits for chain work to finish. One failed poll is not a failed step. */
  const waitFor = useCallback(
    async (stage: 'ready' | 'revoked') => {
      let failures = 0;
      for (let i = 0; i < 80; i++) {
        try {
          const view = await checkSession();
          if (view.stage === stage) return view;
          if (view.stage === 'failed') throw Object.assign(new Error('A transaction was rejected.'), { code: view.operations.find((o) => o.reason)?.reason ?? 'INTERNAL' });
          failures = 0;
        } catch (error) {
          if (codeOf(error) !== 'CHAIN_UNAVAILABLE' && ++failures > 3) throw error;
        }
        await pause(2500);
      }
      throw Object.assign(new Error('The chain did not confirm in time. Try the step again.'), { code: 'CHAIN_UNAVAILABLE' });
    },
    [checkSession]
  );

  const prove = useCallback(async () => {
    const current = savedRef.current!;
    access.current = await withClient((client) => client.proveAccess({ gateId: current.session.gateId, secret: unhex(current.secret), onProving: () => progress('Proving on this device…') }));
    return access.current;
  }, [withClient, progress]);

  /** Runs something that must be refused. */
  const refused = useCallback(async (work: () => Promise<unknown>): Promise<string | null> => {
    try {
      await work();
      return null;
    } catch (error) {
      return codeOf(error);
    }
  }, []);

  const actions: Record<StepId, () => Promise<Omit<Result, 'ms' | 'at'>>> = {
    async connect() {
      const outcome = await connect();
      // The page is about to be replaced by one that tries another gateway.
      if (outcome === 'retrying') return new Promise(() => {});
      if (outcome !== 'ready') throw Object.assign(new Error('No working tunnel. Nothing else was sent.'), { code: 'TUNNEL_UNAVAILABLE' });
      return { ok: true, summary: 'Tunnel ready.' };
    },
    async session() {
      let current = savedRef.current;
      if (!current) {
        const sdk = await import('@saesame/sdk');
        const pending = window.sessionStorage.getItem(PENDING);
        const made = pending ? (JSON.parse(pending) as { secret: string; token: string }) : { secret: hex(sdk.newHolderSecret()), token: hex(crypto.getRandomValues(new Uint8Array(32))) };
        window.sessionStorage.setItem(PENDING, JSON.stringify(made));
        const secret = unhex(made.secret);
        const token = made.token;
        const tokenHash = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
        const pass = window.sessionStorage.getItem(PASS);
        const forget = () => {
          window.sessionStorage.removeItem(PASS);
          setReviewer(false);
        };
        const session = await protectedCall('F2', 'Start a demo session', (t) => createDemo(t, sdk.commitmentOf(secret).toString(), tokenHash, pass)).catch((error) => {
          // A pass that cannot work is dropped, so the next attempt uses the public demo.
          if (codeOf(error) === 'PASS_INVALID') forget();
          throw error;
        });
        forget();
        window.sessionStorage.removeItem(PENDING);
        const earlier = results.connect ? { connect: results.connect } : {};
        current = { secret: hex(secret), token, session, results: earlier };
        persist(current);
      }
      progress('Waiting for BNB testnet to finalize the gate…');
      await waitFor('ready');
      const gate = await withClient((client) => client.readGate(current.session.gateId));
      return { ok: true, summary: `Your gate is on chain at epoch ${gate.epoch}, with a group of 20.` };
    },
    async prove() {
      const grant = await prove();
      return { ok: true, summary: `Accepted. Access lasts until ${new Date(grant.expiresAt * 1000).toLocaleTimeString()}.` };
    },
    async read() {
      const grant = access.current && access.current.expiresAt * 1000 > Date.now() + 5000 ? access.current : await prove();
      const page = await withClient((client) => client.fetchResource(grant, grant.resources[0]!.id));
      setNote(page);
      return { ok: true, summary: 'Content received through the mixnet.' };
    },
    async redeem() {
      const current = savedRef.current!;
      let claim = current.claim;
      if (!claim?.operationId) {
        claim = await withClient((client) => client.prepareClaim({ gateId: current.session.gateId, actionId: current.session.actionId, secret: unhex(current.secret), onProving: () => progress('Proving on this device…') }));
        persist({ ...savedRef.current!, claim });
        claim = await withClient((client) => client.submitClaim(claim!));
        persist({ ...savedRef.current!, claim });
      }
      const last: LastClaim = { claim: { ...claim, ticketSecret: '0x', points: [] }, stage: 'waiting' };
      rememberClaim(last);
      progress('Handed to the relayer…');
      const done = await withClient((client) =>
        client.followClaim(claim!, {
          onChange: (at) => {
            setStage(at.stage);
            rememberClaim({ ...last, stage: at.stage, ...(at.txHash ? { txHash: at.txHash } : {}) });
            progress(at.stage === 'waiting' ? 'Handed to the relayer…' : at.stage === 'sent' ? 'Sent to BNB testnet…' : 'On chain. Waiting for the block to be final…');
          }
        })
      );
      if (done.stage === 'refused') throw Object.assign(new Error('The redemption was rejected.'), { code: done.reason ?? 'INTERNAL' });
      await checkSession().catch(() => undefined);
      return { ok: true, summary: 'Final. Your browser read your ticket back from the contract.', ...(done.txHash ? { txHash: done.txHash } : {}) };
    },
    async replay() {
      const current = savedRef.current!;
      const code = await refused(() =>
        withClient(async (client) => client.submitClaim(await client.prepareClaim({ gateId: current.session.gateId, actionId: current.session.actionId, secret: unhex(current.secret), onProving: () => progress('Proving on this device…') })))
      );
      if (code === null) return { ok: false, summary: 'A second ticket was accepted. This is a defect.' };
      return { ok: code === 'NULLIFIER_USED', code, summary: code === 'NULLIFIER_USED' ? 'Refused: this credential has already redeemed.' : `Refused, but for another reason: ${explain({ code }).title}.` };
    },
    async outsider() {
      const current = savedRef.current!;
      const sdk = await import('@saesame/sdk');
      const code = await refused(() => withClient((client) => client.proveAccess({ gateId: current.session.gateId, secret: sdk.newHolderSecret() })));
      if (code === null) return { ok: false, summary: 'An outsider was given access. This is a defect.' };
      return { ok: code === 'REVOKED', code, summary: code === 'REVOKED' ? 'Refused: no proof can be built for a secret outside the group.' : `Refused, but for another reason: ${explain({ code }).title}.` };
    },
    async revoke() {
      const current = savedRef.current!;
      const view = await checkSession();
      if (view.stage === 'ready') {
        progress('Taking a fresh grant to test afterwards…');
        await prove();
        progress('Publishing the new root…');
        await protectedCall('F2', 'Revoke the demo member', (t) => revokeDemo(t, current.session.sessionId, current.token));
      }
      const done = await waitFor('revoked');
      const tx = done.operations.find((o) => o.kind === 'advance_root')?.txHash;
      const gate = await withClient((client) => client.readGate(current.session.gateId));
      return { ok: true, summary: `Revoked. The gate is now at epoch ${gate.epoch}.`, ...(tx ? { txHash: tx } : {}) };
    },
    async after() {
      const current = savedRef.current!;
      const grant = access.current;
      const old = grant ? await refused(() => withClient((client) => client.fetchResource(grant, grant.resources[0]!.id))) : 'NOT_HELD';
      const again = await refused(() => withClient((client) => client.proveAccess({ gateId: current.session.gateId, secret: unhex(current.secret) })));
      if (old === null || again === null) return { ok: false, summary: 'Revoked access still worked. This is a defect.' };
      const first = old === 'NOT_HELD' ? 'No earlier grant was held after the reload.' : `Old grant refused (${old}).`;
      return { ok: again === 'REVOKED', code: again, summary: `${first} New proof refused: the credential is no longer in the group.` };
    },
    async direct() {
      const outcome = await attemptDirect();
      return outcome === 'refused'
        ? { ok: true, code: 'CSP', summary: 'Refused by the browser before anything left: the service is not in the page’s connect-src.' }
        : { ok: false, summary: 'A direct request was not blocked. Do not rely on this browser for privacy.' };
    },
    async disconnect() {
      const current = savedRef.current!;
      await disconnect();
      const code = await refused(() => withClient((client) => client.readGate(current.session.gateId)));
      if (code === null) return { ok: false, summary: 'A protected read succeeded without a tunnel. This is a defect.' };
      setNote(null);
      return { ok: code === 'TUNNEL_UNAVAILABLE', code, summary: 'Refused: with no tunnel, nothing is sent.' };
    }
  };

  /** True if the step passed. */
  async function run(id: StepId): Promise<boolean> {
    const started = Date.now();
    setRunning({ id, since: started, note: '' });
    try {
      const outcome = await actions[id]();
      record(id, { ...outcome, ms: Date.now() - started });
      return outcome.ok;
    } catch (error) {
      const explained = explain(error);
      record(id, { ok: false, code: explained.code, summary: `${explained.title}. ${explained.detail}`, ms: Date.now() - started });
      return false;
    } finally {
      setRunning(null);
    }
  }

  /** The same steps as the buttons, one after another. It stops at the first that does not pass. */
  async function runAll() {
    setAll(true);
    window.sessionStorage.setItem(RUNNING_ALL, '1');
    try {
      for (const step of STEPS) {
        if (step.id === 'connect' ? tunnelUp : savedRef.current?.results[step.id]?.ok) continue;
        document.getElementById(`step-${step.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        if (!(await run(step.id))) return;
      }
    } finally {
      window.sessionStorage.removeItem(RUNNING_ALL);
      setAll(false);
    }
  }

  // After a reload for another gateway, a run that was going by itself goes on.
  const latestRunAll = useRef(runAll);
  useEffect(() => {
    latestRunAll.current = runAll;
  });
  const resumed = useRef(false);
  useEffect(() => {
    if (!connected || resumed.current || !arrivedByReload) return;
    resumed.current = true;
    if (window.sessionStorage.getItem(RUNNING_ALL) !== null) void latestRunAll.current();
  }, [connected, arrivedByReload]);

  function restart() {
    persist(null);
    window.sessionStorage.removeItem(PENDING);
    access.current = null;
    setStage(null);
    setNote(null);
    setOperations([]);
    setResults((current) => (current.connect && tunnelUp ? { connect: current.connect } : {}));
  }

  function download() {
    const report = {
      kind: 'saesame.demo.session',
      generatedAt: new Date().toISOString(),
      network: 'BNB Smart Chain testnet (97)',
      contracts: DEPLOYMENT.contracts,
      gateId: saved?.session.gateId ?? null,
      actionId: saved?.session.actionId ?? null,
      steps: STEPS.map((s) => ({ step: s.id, title: s.title, ...(results[s.id] ?? { ok: null }) })),
      transactions: operations,
      protectedRequests: [...trace].reverse().map((t) => ({ flow: t.flow, label: t.label, outcome: t.phase, ms: t.ms ?? null, ...(t.code ? { code: t.code } : {}) }))
    };
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(report, null, 2)}\n`], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'saesame-demo-report.json';
    link.click();
    URL.revokeObjectURL(url);
  }

  const passed = STEPS.filter((s) => results[s.id]?.ok).length;
  const finished = STEPS.every((s) => results[s.id]);
  const complete = passed === STEPS.length;
  const isDone = (id: StepId) => (id === 'connect' ? tunnelUp : Boolean(results[id]?.ok));
  const next = STEPS.find((s) => !results[s.id]?.ok);
  const enabled = (step: (typeof STEPS)[number]) => {
    if (running || all || complete || status === 'closed') return false;
    if (step.id === 'connect') return !tunnelUp;
    return tunnelUp && step.needs.every(isDone);
  };

  const extra: Partial<Record<StepId, ReactNode>> = {
    session: tunnelUp && saved && <SharedGate waiting={running?.id === 'session'} />,
    read: note && (
      <figure className="demo__note">
        <figcaption>{note.title}</figcaption>
        <pre tabIndex={0}>{withoutTitle(note)}</pre>
      </figure>
    ),
    redeem: (running?.id === 'redeem' ? stage : results.redeem?.ok && 'final') && <ClaimProgress stage={running?.id === 'redeem' ? stage! : 'final'} />,
    prove: results.prove?.ok && (
      <dl className="demo__seen">
        <div><dt>The service received</dt><dd>a proof, a one-time challenge, the group root and a nullifier that is new every time, because your browser adds randomness of its own</dd></div>
        <div><dt>It did not receive</dt><dd>your secret, your place in the group, a wallet address or a name</dd></div>
      </dl>
    )
  };

  return (
    <div className="demo">
      <header className="demo__bar">
        <Brand />
        <span className="demo__tag">Guided demo</span>
        <div className="demo__tools">
          <ConnectionControl />
          <TraceDrawer />
          <ThemeToggle />
        </div>
      </header>
      <main className="demo__main">
        <div className="demo__head">
          <h1>Be a member without giving your name.</h1>
          <p className="lead">No wallet, no install, no account. The member is fictional. The proof, the mixnet and the testnet transactions are real.</p>
          <div className="demo__progress" role="progressbar" aria-valuemin={0} aria-valuemax={STEPS.length} aria-valuenow={passed} aria-label="Checks passed">
            {STEPS.map((s) => <i key={s.id} data-state={results[s.id] ? (results[s.id]!.ok ? 'ok' : 'bad') : running?.id === s.id ? 'busy' : 'idle'} />)}
          </div>
          <p className="small muted">{passed} of {STEPS.length} checks passed</p>
          <div className="row">
            <Button variant="primary" busy={all} disabled={Boolean(running) || all || finished || status === 'closed'} onClick={() => void runAll()}>
              {all ? 'Running every step' : 'Run every step for me'}
            </Button>
            <span className="small muted">Or take them one at a time below. {DEMO_TIMING}</span>
          </div>
          <RetryNotice />
        </div>

        <div className="demo__cols">
          <ol className="demo__steps">
            {STEPS.map((step, i) => {
              const result = results[step.id];
              const active = running?.id === step.id;
              return (
                <li key={step.id} id={`step-${step.id}`} data-state={active ? 'busy' : result ? (result.ok ? 'ok' : 'bad') : next?.id === step.id ? 'next' : 'idle'}>
                  <span className="demo__n" aria-hidden="true">{result ? (result.ok ? '✓' : '!') : i + 1}</span>
                  <div className="demo__body">
                    <h2>{step.title}</h2>
                    <p className="muted">{step.about}</p>
                    <div aria-live="polite">
                      {active && <p className="small"><span className="spinner" aria-hidden="true" /> {running.note || (step.id === 'connect' ? 'Building the tunnel…' : 'Working through the mixnet…')} <Elapsed since={running.since} /></p>}
                      {!active && result && (
                        <p className={result.ok ? 'demo__result' : 'demo__result demo__result--bad'}>
                          {result.summary} {result.code && result.code !== 'CSP' && <code>{result.code}</code>} <span className="mono small muted">{((step.id === 'connect' && connectMs ? connectMs : result.ms) / 1000).toFixed(1)}s</span>
                          {result.txHash && <><br /><span className="small muted">Transaction </span><ExplorerLink kind="tx" value={result.txHash} /></>}
                        </p>
                      )}
                    </div>
                    {extra[step.id]}
                  </div>
                  <Button small variant={next?.id === step.id ? 'primary' : 'line'} busy={active} disabled={!enabled(step)} onClick={() => void run(step.id)}>
                    {result && !result.ok ? 'Retry' : step.button}
                  </Button>
                </li>
              );
            })}
            {complete && (
              <li className="demo__end" aria-labelledby="demo-end">
                <span className="demo__n" aria-hidden="true">✓</span>
                <div className="demo__body">
                  <h2 id="demo-end">All {STEPS.length} checks passed</h2>
                  <p>You opened a members’ note and claimed one ticket without a name, an account or a wallet. A second claim, a stranger and your own removed card were all refused.</p>
                  <p className="muted">You closed the connection yourself, so this tab sends nothing more. {results.redeem?.txHash && <>Your ticket stays on BNB testnet: <ExplorerLink kind="tx" value={results.redeem.txHash} /></>}</p>
                  <div className="row">
                    <Button variant="primary" onClick={download}>Download report</Button>
                    <Link className="textlink" href="/evidence" prefetch={false}>See the recorded evidence</Link>
                    <a className="textlink" href={DEPLOYMENT.consumerOrigin} rel="noreferrer">See the same thing as a product: Field Library ↗</a>
                  </div>
                </div>
              </li>
            )}
          </ol>

          <aside className="demo__side">
            <section>
              <h3>Your session</h3>
              {saved ? (
                <dl className="kv">
                  <dt>Gate</dt>
                  <dd><Hash value={saved.session.gateId} /></dd>
                  <dt>Group</dt>
                  <dd>20 members, 19 fictional</dd>
                  <dt>Expires</dt>
                  <dd>{dateAndTime(saved.session.expiresAt)}</dd>
                </dl>
              ) : (
                <p className="small muted">Nothing yet. Your credential will exist only in this tab.{reviewer && ' A reviewer pass is ready, so your gate uses reserved capacity.'}</p>
              )}
              {operations.length > 0 && (
                <ul className="demo__ops">
                  {operations.map((o, i) => (
                    <li key={i}>
                      <span>{o.kind.replace('_', ' ')}</span>
                      {o.txHash ? <ExplorerLink kind="tx" value={o.txHash} /> : <span className="small muted">{operationLabel(o.status)}</span>}
                    </li>
                  ))}
                </ul>
              )}
              <div className="row">
                <Button small variant="line" disabled={Object.keys(results).length === 0} onClick={download}>Download report</Button>
                {saved && <Button small onClick={restart} disabled={Boolean(running) || all}>Start over</Button>}
              </div>
            </section>
            <EarlierClaim current={saved?.claim?.operationId} />
            {status === 'closed' && !retrying && !complete && (
              <Notice tone={connectError ? 'warn' : 'info'} title={connectError ? 'This gateway did not work' : 'The tunnel is closed'}>
                {connectError ?? 'Reload the page to connect again.'} Your session and results are kept in this tab.
                <div className="row"><ReloadButton /></div>
              </Notice>
            )}
            {finished && !complete && (
              <Notice tone="warn" title={`${STEPS.length - passed} checks did not pass`}>
                <Link className="textlink" href="/evidence" prefetch={false}>See the recorded evidence</Link>
              </Notice>
            )}
            <p className="small muted">
              Not hidden: loading this site, the circuit files and the Nym gateway show your address to those hosts. A group of 20 is small. <Link className="textlink" href="/docs/privacy-limitations" prefetch={false}>Limits</Link>
            </p>
          </aside>
        </div>
      </main>
    </div>
  );
}
