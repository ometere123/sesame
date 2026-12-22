/**
 * Median request time per flow, direct against Nym, on one axis. Bars are medians, the tick is the
 * 95th percentile. Every bar is named in text, so the route never depends on colour.
 */
export interface Row {
  flow: string;
  request: string;
  route: string;
  ok: number;
  failed: number;
  medianMs: number;
  p95Ms: number;
  sentBytes: number;
  receivedBytes: number;
}

export const REQUEST_NAMES: Record<string, string> = {
  'F1 eth_call': 'Read the gate or action from chain',
  'F1 eth_getBlockByNumber': 'Read the finalized block',
  'F2 policy': 'Fetch the gate policy',
  'F2 challenge': 'Request a one-time challenge',
  'F3 snapshot': 'Download the whole group',
  'F4 verify': 'Verify a proof',
  'F5 resource': 'Fetch protected content',
  'F6 status': 'Check a redemption'
};

export function pairs(rows: Row[]) {
  return Object.keys(REQUEST_NAMES).flatMap((key) => {
    const [flow, request] = key.split(' ');
    const of = (route: string) => rows.find((r) => r.flow === flow && r.request === request && r.route === route);
    const direct = of('direct');
    const nym = of('nym');
    return direct && nym ? [{ key, flow: flow!, name: REQUEST_NAMES[key]!, direct, nym }] : [];
  });
}

export function LatencyChart({ rows }: { rows: Row[] }) {
  const data = pairs(rows);
  if (!data.length) return <p className="muted">No benchmark has been recorded.</p>;
  // Four equal steps of a round number of milliseconds.
  const top = Math.ceil(Math.max(...data.flatMap((d) => [d.direct.p95Ms, d.nym.p95Ms])) / 2000) * 2000;
  const at = (ms: number) => `${(ms / top) * 100}%`;
  return (
    <figure className="latency">
      <figcaption className="latency__legend">
        <span data-route="direct">Direct</span>
        <span data-route="nym">Through Nym</span>
        <span className="muted">bar: median · tick: 95th percentile · milliseconds</span>
      </figcaption>
      {data.map((d) => (
        <div className="latency__row" key={d.key}>
          <div className="latency__name"><span className="flow">{d.flow}</span> {d.name}</div>
          <div className="latency__bars">
            {[d.direct, d.nym].map((r) => (
              <div className="latency__bar" data-route={r.route} key={r.route} tabIndex={0}>
                <span className="latency__track">
                  <i style={{ width: at(r.medianMs) }} />
                  <b style={{ left: at(r.p95Ms) }} />
                </span>
                <span className="latency__value">{r.route === 'nym' ? 'Nym' : 'Direct'} {r.medianMs.toLocaleString('en')}</span>
                <span className="latency__tip" role="tooltip">{r.ok} of {r.ok + r.failed} succeeded · median {r.medianMs} ms · p95 {r.p95Ms} ms · {r.sentBytes} B sent, {r.receivedBytes} B received</span>
              </div>
            ))}
          </div>
        </div>
      ))}
      <div className="latency__axis" aria-hidden="true">
        <span />
        <div>{[0, 0.25, 0.5, 0.75, 1].map((f) => <span key={f} style={{ left: `${f * 100}%` }}>{Math.round(top * f)}</span>)}</div>
      </div>
    </figure>
  );
}
