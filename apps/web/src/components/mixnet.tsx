'use client';
/**
 * The network path, drawn: browser, entry gateway, three mix layers, exit, destination. Packets take
 * different routes through the layers. The captions say what each end learns, including the part
 * that is not hidden.
 */
import { useEffect, useState } from 'react';

type Point = [number, number];
const ROUTES = [[0, 2, 1], [2, 0, 0], [1, 1, 2], [0, 1, 0], [2, 2, 1]];

function layout(vertical: boolean) {
  const along = vertical ? [64, 168, 258, 338, 418, 508, 612] : [96, 250, 420, 560, 700, 870, 1054];
  const across = vertical ? [88, 210, 332] : [92, 184, 276];
  const at = (a: number, c: number): Point => (vertical ? [c, a] : [a, c]);
  const centre = across[1]!;
  return {
    width: vertical ? 420 : 1160,
    height: vertical ? 690 : 368,
    browser: at(along[0]!, centre),
    entry: at(along[1]!, centre),
    layers: [2, 3, 4].map((i) => across.map((c) => at(along[i]!, c))),
    exit: at(along[5]!, centre),
    targets: vertical ? [at(along[6]!, 118), at(along[6]!, 302)] : [at(along[6]!, 118), at(along[6]!, 250)]
  };
}

function Figure({ vertical, animate }: { vertical: boolean; animate: boolean }) {
  const g = layout(vertical);
  const path = (points: Point[]) => `M${points.map((p) => p.join(' ')).join(' L')}`;
  const routes = ROUTES.map((r, i) => path([g.browser, g.entry, ...r.map((n, layer) => g.layers[layer]![n]!), g.exit, g.targets[i % 2]!]));
  const lattice = [
    ...g.layers[0]!.map((p) => path([g.entry, p])),
    ...[0, 1].flatMap((l) => g.layers[l]!.flatMap((a) => g.layers[l + 1]!.map((b) => path([a, b])))),
    ...g.layers[2]!.map((p) => path([p, g.exit]))
  ];
  const Label = ({ point, dy, title, note, anchor = 'middle' }: { point: Point; dy: number; title: string; note?: string; anchor?: 'middle' | 'start' }) => (
    <g textAnchor={anchor}>
      <text x={point[0]} y={point[1] + dy} fontSize="14" fontWeight="600" style={{ fill: 'var(--ink)' }}>{title}</text>
      {note && <text x={point[0]} y={point[1] + dy + 17} fontSize="12" style={{ fill: 'var(--muted)' }}>{note}</text>}
    </g>
  );
  return (
    <svg viewBox={`0 0 ${g.width} ${g.height}`} width="100%" role="img" aria-label="Your browser sends each protected request through an entry gateway, three layers of mix nodes and an exit gateway before it reaches the gate service or BNB testnet." fontFamily="var(--sans)">
      {lattice.map((d, i) => <path key={i} d={d} style={{ stroke: 'var(--line)' }} strokeWidth="1" fill="none" />)}
      <path d={path([g.browser, g.entry])} style={{ stroke: 'var(--ink)' }} strokeWidth="1.5" fill="none" />
      {g.targets.map((t, i) => <path key={i} d={path([g.exit, t])} style={{ stroke: 'var(--ink)' }} strokeWidth="1.5" strokeDasharray="4 5" fill="none" />)}
      {g.layers.flat().map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="9" style={{ fill: 'var(--paper)', stroke: 'var(--faint)' }} strokeWidth="1.5" />)}
      {[g.entry, g.exit].map((p, i) => <rect key={i} x={p[0] - 13} y={p[1] - 13} width="26" height="26" rx="6" style={{ fill: 'var(--paper)', stroke: 'var(--accent)' }} strokeWidth="2" />)}
      <rect x={g.browser[0] - 30} y={g.browser[1] - 24} width="60" height="48" rx="9" style={{ fill: 'var(--brand-tile)' }} />
      <path d={`M${g.browser[0] - 14} ${g.browser[1] + 2}l8 8 18 -18`} stroke="#d2f562" strokeWidth="3.5" fill="none" strokeLinecap="round" />
      {g.targets.map((t, i) => <rect key={i} x={t[0] - 22} y={t[1] - 22} width="44" height="44" rx="9" style={{ fill: 'var(--wash)', stroke: 'var(--ink)' }} strokeWidth="1.5" />)}
      {animate && routes.map((d, i) => (
        <rect key={i} x="-5" y="-5" width="10" height="10" rx="2.5" style={{ fill: 'var(--accent)' }}>
          <animateMotion dur="5.5s" begin={`${-i * 1.1}s`} repeatCount="indefinite" path={d} />
        </rect>
      ))}
      <Label point={g.browser} dy={vertical ? -52 : 50} title="Your browser" note="builds the proof" />
      <Label point={vertical ? [g.entry[0] + 26, g.entry[1]] : g.entry} dy={vertical ? -4 : 42} title="Entry gateway" note={vertical ? undefined : 'sees your IP, not the target'} anchor={vertical ? 'start' : 'middle'} />
      {vertical ? <text x={g.entry[0] + 26} y={g.entry[1] + 16} fontSize="12" style={{ fill: 'var(--muted)' }}>sees your IP, not the target</text> : null}
      <Label point={g.layers[1]![1]!} dy={vertical ? 0 : 140} title={vertical ? '' : 'Three mix layers'} note={vertical ? undefined : 'reorder and delay packets'} />
      <Label point={vertical ? [g.exit[0] + 26, g.exit[1]] : g.exit} dy={vertical ? -4 : 42} title="Exit gateway" anchor={vertical ? 'start' : 'middle'} note={vertical ? undefined : 'sees the target, not your IP'} />
      {vertical ? <text x={g.exit[0] + 26} y={g.exit[1] + 16} fontSize="12" style={{ fill: 'var(--muted)' }}>sees the target, not your IP</text> : null}
      <Label point={g.targets[0]!} dy={vertical ? 46 : -38} title="Gate service" />
      <Label point={g.targets[1]!} dy={vertical ? 46 : 48} title="BNB testnet" />
    </svg>
  );
}

export function Mixnet() {
  const [animate, setAnimate] = useState(false);
  useEffect(() => setAnimate(!window.matchMedia('(prefers-reduced-motion: reduce)').matches), []);
  return (
    <figure style={{ margin: 0 }}>
      <div className="only-wide"><Figure vertical={false} animate={animate} /></div>
      <div className="only-narrow"><Figure vertical animate={animate} /></div>
      <style>{`.only-narrow{display:none;max-width:420px;margin:0 auto}@media (max-width:760px){.only-wide{display:none}.only-narrow{display:block}}`}</style>
      <figcaption className="small muted" style={{ marginTop: 10, textAlign: 'center' }}>Diagram. Packet routes are illustrative; the Nym client chooses the real ones.</figcaption>
    </figure>
  );
}
