'use client';
import { useState } from 'react';
import { Button } from './ui';

const DEVICE = [
  ['secret', 'Random bytes that make your commitment'],
  ['position', 'Which entry in the group is yours'],
  ['merklePath', 'The siblings from your entry to the root']
] as const;

const WIRE = [
  ['merkleTreeRoot', 'The group’s public root, as on chain'],
  ['scope · message', 'This challenge, this site, this epoch, and randomness your browser chose'],
  ['holderNonce', 'Fresh random bytes, new for every proof'],
  ['nullifier', 'Different for every proof, whatever the service sends'],
  ['points', 'The proof itself'],
  ['merkleTreeDepth', 'A fixed circuit parameter']
] as const;

const SIZE = 24;
const YOU = 13;

/** The same group, as the holder knows it and as the verifier receives it. */
export function AnonymitySet() {
  const [view, setView] = useState<'holder' | 'verifier'>('holder');
  const holder = view === 'holder';
  return (
    <div>
      <div className="row" role="group" aria-label="Point of view">
        <Button small variant={holder ? 'signal' : 'line'} aria-pressed={holder} onClick={() => setView('holder')} className={holder ? '' : 'on-night'}>What you know</Button>
        <Button small variant={holder ? 'line' : 'signal'} aria-pressed={!holder} onClick={() => setView('verifier')} className={holder ? 'on-night' : ''}>What the verifier gets</Button>
      </div>
      <div className="anon">
      <ul className="set" aria-label={`A group of ${SIZE} members`}>
        {Array.from({ length: SIZE }, (_, i) => (
          <li key={i} data-you={holder && i === YOU} data-blind={!holder} style={{ transitionDelay: `${(i % 8) * 25}ms` }}>
            {holder && i === YOU ? 'you' : ''}
          </li>
        ))}
      </ul>
      <div className="payload">
        <span className="eyebrow">{holder ? 'Stays on your device' : 'Sent to the verifier'}</span>
        <dl>
          {(holder ? DEVICE : WIRE).map(([field, meaning]) => (
            <div key={field}>
              <dt className="mono">{field}</dt>
              <dd>{meaning}</dd>
            </div>
          ))}
        </dl>
      </div>
      </div>
      <p className="muted" style={{ marginTop: 18, minHeight: '3.2em' }}>
        {holder
          ? 'Your browser holds the secret behind one commitment in the published group. It finds its own position locally, so no request ever asks for “my” entry.'
          : 'A proof that one of these commitments is yours, bound to this challenge and this site. No position, no commitment, no wallet, no account.'}
      </p>
      <style>{`
        .on-night{color:#eef3f0;border-color:var(--night-line)} .on-night:hover{background:var(--night-2);border-color:var(--night-muted)}
        .anon{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:clamp(24px,5vw,64px);align-items:start}
        @media (max-width:860px){.anon{grid-template-columns:minmax(0,1fr)}}
        .payload{margin-top:22px;animation:rise 260ms var(--ease)}
        .payload dl{margin:14px 0 0}
        .payload dl>div{display:grid;grid-template-columns:minmax(120px,max-content) minmax(0,1fr);gap:16px;padding:11px 0;border-top:1px solid var(--night-line);font-size:.9375rem}
        .payload dt{color:var(--signal);font-size:.8125rem} .payload dd{margin:0;color:var(--night-muted)}
        .set{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:8px;margin-top:22px;max-width:520px}
        .set li{aspect-ratio:1;border-radius:8px;background:var(--night-2);border:1px solid var(--night-line);display:grid;place-items:center;font:500 .75rem var(--mono);color:var(--night);transition:background 280ms var(--ease),border-color 280ms var(--ease)}
        .set li[data-you='true']{background:var(--signal);border-color:var(--signal)}
        .set li[data-blind='true']{background:#24342d;border-color:#3b5348}
      `}</style>
      <p className="small muted">Illustration with 24 members. Privacy depends on the real size of a group: in a very small group, or with unusual timing, a member can be guessed.</p>
    </div>
  );
}
