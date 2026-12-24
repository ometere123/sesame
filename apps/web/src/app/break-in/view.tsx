'use client';
/**
 * Six attacks, carried out for real by this page. Each names who refused it. An attack that gets
 * through is shown as a defect, and one that could not be carried out is not counted as refused.
 */
import type { Access, PrivacyTransport } from '@saesame/sdk';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Brand } from '@/components/brand';
import { ConnectionControl, ReloadButton, RetryNotice, TraceDrawer } from '@/components/connection';
import { ThemeToggle } from '@/components/theme';
import { Button, ExplorerLink, Notice } from '@/components/ui';
import demo from '@/lib/demo.json';
import { createDemo, demoStatus, revokeDemo, type DemoSession } from '@/lib/demo-session';
import { DEPLOYMENT } from '@/lib/deployment';
import { attemptDirect } from '@/lib/direct';
import { explain } from '@/lib/errors';
import { useRuntime } from '@/lib/runtime';

type AttackId = 'second' | 'outsider' | 'removed' | 'copied' | 'direct' | 'tunnel';
interface Outcome {
  /** false: it got through. null: it could not be tried. */
  refused: boolean | null;
  summary: string;
  by?: string;
  tx?: { label: string; hash: string };
}

const ATTACKS: Array<{ id: AttackId; title: string; about: string; button: string }> = [
  { id: 'second', title: 'Claim the same benefit twice', about: 'A public test card that has already claimed a place asks for another one. First at the service, then at the contract itself.', button: 'Claim again' },
  { id: 'outsider', title: 'Get in without being a member', about: 'A new card nobody let in tries to make a proof. Then a real member’s proof is changed by one digit and sent.', button: 'Try as an outsider' },
  { id: 'removed', title: 'Come back after being removed', about: 'You get a card and a group of your own, get in, and are removed. Then both the old access and a new proof are tried.', button: 'Try a removed card' },
  { id: 'copied', title: 'Use a copied pass', about: 'The message that let a member in is recorded and sent a second time. Then the member’s access pass is changed to last longer.', button: 'Use the copy' },
  { id: 'direct', title: 'Skip Nym', about: 'The page asks your browser to contact the service directly, which would show it your address.', button: 'Go direct' },
  { id: 'tunnel', title: 'Cut the connection to Nym', about: 'Nym is disconnected and the page asks anyway. This ends the connection in this tab, so try it last.', button: 'Cut it' }
];

const STORE = 'saesame.break-in.v1';
/** A visitor who finished the guided demo has already been removed from a group of their own. */
const DEMO_STORE = 'saesame.demo.v1';
interface Removed { secret: string; token: string; session: DemoSession; tx?: string }

const GATE = demo.gateId as `0x${string}`;
const ACTION = demo.actionId as `0x${string}`;
const CONTRACT = [
  { type: 'function', name: 'usedNullifier', stateMutability: 'view', inputs: [{ name: 'gateId', type: 'bytes32' }, { name: 'actionId', type: 'bytes32' }, { name: 'nullifier', type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'redeem', stateMutability: 'nonpayable', inputs: [{ name: 'gateId', type: 'bytes32' }, { name: 'actionId', type: 'bytes32' }, { name: 'epoch', type: 'uint64' }, { name: 'nullifier', type: 'uint256' }, { name: 'ticketCommitment', type: 'bytes32' }, { name: 'points', type: 'uint256[8]' }], outputs: [] },
  { type: 'error', name: 'AlreadyRedeemed', inputs: [] }
] as const;

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (value: string) => Uint8Array.from(value.match(/../g) ?? [], (b) => parseInt(b, 16));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const oneOf = <T,>(all: readonly T[]): T => all[crypto.getRandomValues(new Uint8Array(1))[0]! % all.length]!;
const read = <T,>(key: string): T | null => {
  try {
    return JSON.parse(window.sessionStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
};
const codeOf = (error: unknown) => (error as { code?: string }).code ?? 'INTERNAL';
/** The code of the refusal, or null if it was let through. */
const refusal = (work: Promise<unknown>) => work.then(() => null, codeOf);

/** Passes everything on, and lets one attack see or change the message that carries a proof. */
function wiretap(transport: PrivacyTransport, onProof: (url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => typeof init): PrivacyTransport {
  return {
    get status() { return transport.status; },
    connect: () => transport.connect(),
    disconnect: () => transport.disconnect(),
    privacyFetch: (url, init) => transport.privacyFetch(url, url.endsWith('/v1/verify') ? (onProof(url, init as never) as never) : init)
  };
}

export function BreakIn() {
  const { status, tunnelUp, connect, disconnect, connectError, left, retrying, withClient, protectedCall, prepare } = useRuntime();
  useEffect(prepare, [prepare]);
  const [results, setResults] = useState<Partial<Record<AttackId, Outcome>>>({});
  const [running, setRunning] = useState<{ id: AttackId; note: string } | null>(null);
  const [all, setAll] = useState(false);
  const removed = useRef<Removed | null>(null);

  const note = (text: string) => setRunning((now) => now && { ...now, note: text });
  const proving = () => note('Proving on this device…');

  /** A second client over the same tunnel, with somebody listening in this browser. */
  async function tapped(onProof: Parameters<typeof wiretap>[1], secret: Uint8Array): Promise<Access> {
    const { createSaesameClient } = await import('@saesame/sdk');
    return protectedCall('F4', 'Prove with a watched message', (transport) =>
      createSaesameClient({
        transport: wiretap(transport, onProof),
        apiUrl: DEPLOYMENT.apiUrl,
        rpcUrl: DEPLOYMENT.rpcUrl,
        contracts: DEPLOYMENT.contracts,
        audience: window.location.origin,
        trustedIssuers: DEPLOYMENT.trustedIssuers,
        loadArtifacts: async () => {
          // eslint-disable-next-line no-restricted-globals -- this site's own public files, as in runtime.tsx
          const file = async (name: string) => new Uint8Array(await (await fetch(`/artifacts/${name}`)).arrayBuffer());
          return { wasm: await file('semaphore-10.wasm'), zkey: await file('semaphore-10.zkey') };
        }
      }).proveAccess({ gateId: GATE, secret, onProving: proving })
    );
  }

  const attacks: Record<AttackId, () => Promise<Outcome>> = {
    async second() {
      const card = oneOf(demo.claimed);
      return withClient(async (client) => {
        const claim = await client.prepareClaim({ gateId: GATE, actionId: ACTION, secret: unhex(card.secret), onProving: proving });
        const args = [claim.gateId, claim.actionId, BigInt(claim.nullifier)] as const;
        const contract = { address: DEPLOYMENT.contracts.actionGate, abi: CONTRACT } as const;
        // Never the first claim: that would use up the card.
        if (!(await client.chain.readContract({ ...contract, functionName: 'usedNullifier', args }))) {
          return { refused: null, summary: 'This card has not claimed yet, so there was nothing to try.' };
        }
        note('Asking the service…');
        const service = await refusal(client.submitClaim(claim));
        note('Asking the contract…');
        const points = claim.points.map(BigInt) as unknown as readonly [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
        const chain = await client.chain
          .simulateContract({ ...contract, functionName: 'redeem', args: [claim.gateId, claim.actionId, BigInt(claim.epoch), BigInt(claim.nullifier), claim.ticketCommitment, points] })
          .then(() => null, (error: Error) => (error.message.includes('AlreadyRedeemed') ? 'AlreadyRedeemed' : codeOf(error)));
        if (service === null || chain === null) return { refused: false, summary: 'A second claim was accepted. This is a defect.' };
        if (service !== 'NULLIFIER_USED' || chain !== 'AlreadyRedeemed') throw Object.assign(new Error(), { code: service !== 'NULLIFIER_USED' ? service : 'CHAIN_UNAVAILABLE' });
        return {
          refused: true,
          by: 'The contract on BNB testnet, and the service before it',
          summary: 'The proof is valid, but its card has already been used for this benefit. The contract answers “AlreadyRedeemed”. Nobody learned which card it is.',
          ...(card.txHash ? { tx: { label: 'The first claim', hash: card.txHash } } : {})
        };
      });
    },
    async outsider() {
      const sdk = await import('@saesame/sdk');
      const own = await refusal(withClient((client) => client.proveAccess({ gateId: GATE, secret: sdk.newHolderSecret() })));
      let changed = false;
      const forged = await refusal(
        tapped((_, init) => {
          const message = JSON.parse(init.body!) as { proof: { points: string[] } };
          message.proof.points[0] = (BigInt(message.proof.points[0]!) + 1n).toString();
          changed = true;
          return { ...init, body: JSON.stringify(message) };
        }, unhex(oneOf(demo.credentials).secret))
      );
      if (own === null || (changed && forged === null)) return { refused: false, summary: 'An outsider got in. This is a defect.' };
      if (own !== 'REVOKED' || forged !== 'BAD_PROOF') throw Object.assign(new Error(), { code: own !== 'REVOKED' ? own : forged });
      return { refused: true, by: 'Mathematics, then the proof checker on BNB testnet', summary: 'No proof can be made for a card that is not on the list. The changed proof was sent, and the service refused it after the contract had checked it.' };
    },
    async removed() {
      const sdk = await import('@saesame/sdk');
      const earlier = removed.current ?? read<Removed>(STORE);
      const guided = read<{ secret: string; token: string; session: DemoSession; results: { revoke?: { ok: boolean; txHash?: string } } }>(DEMO_STORE);
      let mine = [earlier, guided?.results.revoke?.ok ? { secret: guided.secret, token: guided.token, session: guided.session, ...(guided.results.revoke.txHash ? { tx: guided.results.revoke.txHash } : {}) } : null]
        .find((one) => one && one.session.expiresAt * 1000 > Date.now()) ?? null;
      const keep = (next: Removed) => {
        mine = next;
        removed.current = next;
        window.sessionStorage.setItem(STORE, JSON.stringify(next));
      };
      if (!mine) {
        note('Making a group for you on BNB testnet…');
        const secret = sdk.newHolderSecret();
        const token = hex(crypto.getRandomValues(new Uint8Array(32)));
        const tokenHash = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
        keep({ secret: hex(secret), token, session: await protectedCall('F2', 'Start a demo session', (t) => createDemo(t, sdk.commitmentOf(secret).toString(), tokenHash)) });
      }
      const { secret, token, session } = mine!;
      const wait = async (stage: 'ready' | 'revoked') => {
        let failures = 0;
        for (let i = 0; i < 80; i++) {
          const view = await protectedCall('F2', 'Check the demo session', (t) => demoStatus(t, session.sessionId, token)).catch((error) => {
            if (++failures > 3) throw error;
            return null;
          });
          if (view && (view.stage === stage || view.stage === 'revoked')) return view;
          if (view?.stage === 'failed') throw Object.assign(new Error(), { code: 'REVERTED' });
          await pause(2500);
        }
        throw Object.assign(new Error(), { code: 'CHAIN_UNAVAILABLE' });
      };
      let access: Access | null = null;
      if ((await wait('ready')).stage === 'ready') {
        access = await withClient((client) => client.proveAccess({ gateId: session.gateId, secret: unhex(secret), onProving: proving }));
        note('You are in. Removing your card…');
        await protectedCall('F2', 'Revoke the demo member', (t) => revokeDemo(t, session.sessionId, token));
      }
      note('Writing the new member list to BNB testnet…');
      const tx = (await wait('revoked')).operations.find((o) => o.kind === 'advance_root')?.txHash ?? mine!.tx;
      const old = access && (await refusal(withClient((client) => client.fetchResource(access, access.resources[0]!.id))));
      const again = await refusal(withClient((client) => client.proveAccess({ gateId: session.gateId, secret: unhex(secret) })));
      if ((access && old === null) || again === null) return { refused: false, summary: 'A removed card got in. This is a defect.' };
      if ((access && old !== 'STALE_ROOT') || again !== 'REVOKED') throw Object.assign(new Error(), { code: again !== 'REVOKED' ? again : old });
      return {
        refused: true,
        by: 'The member list on BNB testnet',
        summary: `${access ? 'You were in a moment ago. The service read the new list and refused the old access. ' : ''}Your card is no longer on the list, so no new proof can be made.`,
        ...(tx ? { tx: { label: 'The removal', hash: tx } } : {})
      };
    },
    async copied() {
      let copy: { url: string; init: { method?: string; headers?: Record<string, string>; body?: string } } | null = null;
      const access = await tapped((url, init) => {
        copy = { url, init };
        return init;
      }, unhex(oneOf(demo.credentials).secret));
      const send = async (url: string, init: object) => {
        const reply = (await (await protectedCall('F4', 'Send the copy', (t) => t.privacyFetch(url, init as never))).json()) as { ok: boolean; error?: { code: string } };
        return reply.ok ? null : (reply.error?.code ?? 'INTERNAL');
      };
      const repeated = await send(copy!.url, copy!.init);
      // The middle part of a pass says what it allows. One more day, and the signature no longer fits.
      const [head, claims, signature] = access.capability.split('.') as [string, string, string];
      const body = JSON.parse(atob(claims.replaceAll('-', '+').replaceAll('_', '/'))) as { exp: number };
      const longer = btoa(JSON.stringify({ ...body, exp: body.exp + 86_400 })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
      const changed = await send(`${DEPLOYMENT.apiUrl}/v1/resources/${access.resources[0]!.id}`, { method: 'GET', headers: { authorization: `Bearer ${head}.${longer}.${signature}` } });
      if (repeated === null || changed === null) return { refused: false, summary: 'A copy was accepted. This is a defect.' };
      if (repeated !== 'CHALLENGE_USED' || changed !== 'UNAUTHORIZED') throw Object.assign(new Error(), { code: repeated !== 'CHALLENGE_USED' ? repeated : changed });
      return {
        refused: true,
        by: 'The service',
        summary: 'Each proof answers a question that is asked once, so the copy came too late. The changed pass no longer fits its signature. What does work: an unchanged pass, stolen from a member’s browser, opens the same notes until it runs out, five minutes at most.'
      };
    },
    async direct() {
      return (await attemptDirect()) === 'refused'
        ? { refused: true, by: 'Your own browser', summary: 'It stopped the request before anything left. This page’s security policy names no way to the service except through Nym.' }
        : { refused: false, summary: 'A direct request was not blocked. Do not rely on this browser for privacy.' };
    },
    async tunnel() {
      await disconnect();
      const code = await refusal(withClient((client) => client.readGate(GATE)));
      if (code === null) return { refused: false, summary: 'A request got through without Nym. This is a defect.' };
      return { refused: code === 'TUNNEL_UNAVAILABLE' ? true : null, by: 'This page', summary: 'Without Nym there is no other way to send, so nothing was sent.' };
    }
  };

  async function run(id: AttackId) {
    setRunning({ id, note: 'Working through Nym…' });
    try {
      const outcome = await attacks[id]();
      setResults((now) => ({ ...now, [id]: outcome }));
    } catch (error) {
      const { title, detail } = explain(error);
      setResults((now) => ({ ...now, [id]: { refused: null, summary: `This could not be tried. ${title}. ${detail}` } }));
    } finally {
      setRunning(null);
    }
  }
  async function runAll() {
    setAll(true);
    try {
      if (!tunnelUp && (await connect()) !== 'ready') return;
      for (const { id } of ATTACKS) {
        document.getElementById(`attack-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        await run(id);
      }
    } finally {
      setAll(false);
    }
  }

  const held = ATTACKS.filter((a) => results[a.id]?.refused).length;
  const closed = status === 'closed';
  return (
    <div className="demo">
      <header className="demo__bar">
        <Brand />
        <span className="demo__tag">Try to break in</span>
        <div className="demo__tools"><ConnectionControl /><TraceDrawer /><ThemeToggle /></div>
      </header>
      <main className="demo__main">
        <div className="demo__head">
          <h1>Six ways in that must not work.</h1>
          <p className="lead">Nothing here is played back. Your browser makes each attempt now, and the page says who refused it. The cards are fictional and public.</p>
          <div className="row">
            <Button variant="primary" busy={all} disabled={Boolean(running) || all || closed} onClick={() => void runAll()}>{all ? 'Trying all six' : tunnelUp ? 'Try all six' : 'Connect to Nym and try all six'}</Button>
            <span className="small muted" role="status">{held} of {ATTACKS.length} refused</span>
          </div>
          <RetryNotice />
          {closed && !retrying && !left && <Notice tone="warn" title="Nym is disconnected">{connectError ?? 'Reload the page to connect again.'}<div className="row"><ReloadButton /></div></Notice>}
        </div>
        <ol className="demo__steps">
          {ATTACKS.map((attack, i) => {
            const result = results[attack.id];
            const active = running?.id === attack.id;
            const state = active ? 'busy' : !result ? 'idle' : result.refused ? 'ok' : result.refused === false ? 'bad' : 'next';
            return (
              <li key={attack.id} id={`attack-${attack.id}`} data-state={state}>
                <span className="demo__n" aria-hidden="true">{!active && result?.refused ? '✓' : result?.refused === false ? '!' : i + 1}</span>
                <div className="demo__body">
                  <h2>{attack.title}</h2>
                  <p className="muted">{attack.about}</p>
                  <div aria-live="polite">
                    {active && <p className="small"><span className="spinner" aria-hidden="true" /> {running.note}</p>}
                    {!active && result && (
                      <div className={result.refused === false ? 'demo__result demo__result--bad' : 'demo__result'}>
                        {result.refused && <p><strong>Refused by: {result.by}.</strong></p>}
                        <p>{result.summary}</p>
                        {result.tx && <p className="small muted">{result.tx.label} on BNB testnet: <ExplorerLink kind="tx" value={result.tx.hash} /></p>}
                      </div>
                    )}
                  </div>
                </div>
                <Button small variant="line" busy={active} disabled={Boolean(running) || all || !tunnelUp} onClick={() => void run(attack.id)}>{attack.button}</Button>
              </li>
            );
          })}
        </ol>
        <p className="muted">What would work: guessing in a very small group, watching both ends of the network, or taking over your browser. See the <Link className="textlink" href="/docs/privacy-limitations" prefetch={false}>limits</Link> and the <Link className="textlink" href="/evidence" prefetch={false}>recorded evidence</Link>.</p>
      </main>
    </div>
  );
}
