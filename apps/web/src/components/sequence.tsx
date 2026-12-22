'use client';
import { useRuntime } from '@/lib/runtime';

export interface Stage {
  /** Matches the SDK step label, or "local-proof" for proving. */
  id: string;
  title: string;
  note: string;
}

/** Live progress of one operation, driven by the SDK's own step events. */
export function Sequence({ stages, since, proving, done, failed }: { stages: Stage[]; since: number; proving: boolean; done: boolean; failed: boolean }) {
  const { trace } = useRuntime();
  const recent = trace.filter((t) => t.at >= since);
  let reached = false;
  const states = stages.map((stage) => {
    const entry = recent.find((t) => t.label === stage.id);
    let state: 'idle' | 'active' | 'done' | 'failed' = 'idle';
    let ms = entry?.ms;
    if (stage.id === 'local-proof') {
      const finished = recent.some((t) => t.label === 'Verify the proof' || t.label === 'Submit the redemption');
      state = finished || done ? 'done' : proving ? (failed ? 'failed' : 'active') : 'idle';
      ms = undefined;
    } else if (entry) state = entry.phase === 'start' ? 'active' : entry.phase === 'done' ? 'done' : 'failed';
    if (state === 'active' || state === 'failed') reached = true;
    return { ...stage, state, ms };
  });
  if (failed && !reached) {
    const next = states.find((s) => s.state === 'idle');
    if (next) next.state = 'failed';
  }
  return (
    <ol className="sequence" aria-live="polite">
      {states.map((stage, i) => (
        <li key={stage.id} data-state={stage.state}>
          <span className="dot" aria-hidden="true">{stage.state === 'done' ? '✓' : stage.state === 'failed' ? '!' : i + 1}</span>
          <div>
            <strong>{stage.title}</strong>
            <span className="small muted">{stage.note}</span>
            <span className="sr">{stage.state}</span>
          </div>
          <span className="mono small muted" style={{ lineHeight: '28px' }}>{stage.ms === undefined ? (stage.state === 'active' ? '…' : '') : `${(stage.ms / 1000).toFixed(2)}s`}</span>
        </li>
      ))}
    </ol>
  );
}
