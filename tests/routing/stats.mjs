// Shared by the benchmark and by evidence:verify, which recomputes the summary from raw samples.
export function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

/** One row per flow, request and route. Failed requests are counted, not timed. */
export function summarise(samples) {
  const rows = new Map();
  for (const sample of samples) {
    if (sample.flow === 'ip' || sample.flow === 'setup') continue;
    const key = `${sample.flow} ${sample.request} ${sample.route}`;
    if (!rows.has(key)) rows.set(key, { flow: sample.flow, request: sample.request, route: sample.route, times: [], failed: 0, sent: [], received: [] });
    const row = rows.get(key);
    if (!sample.ok) row.failed += 1;
    else {
      row.times.push(sample.ms);
      row.sent.push(sample.sent);
      row.received.push(sample.received);
    }
  }
  return [...rows.values()]
    .map(({ flow, request, route, times, failed, sent, received }) => {
      times.sort((a, b) => a - b);
      const median = (list) => percentile([...list].sort((a, b) => a - b), 50);
      return { flow, request, route, ok: times.length, failed, medianMs: percentile(times, 50), p95Ms: percentile(times, 95), sentBytes: median(sent), receivedBytes: median(received) };
    })
    .sort((a, b) => `${a.flow} ${a.request} ${a.route}`.localeCompare(`${b.flow} ${b.request} ${b.route}`));
}

/** @param {Array<{ ok: boolean, ms: number | null }>} samples */
export function summariseConnections(samples) {
  const times = samples.filter((s) => s.ok).map((s) => s.ms).sort((a, b) => a - b);
  return { attempts: samples.length, connected: times.length, failed: samples.length - times.length, medianMs: percentile(times, 50), p95Ms: percentile(times, 95), fastestMs: times[0] ?? null, slowestMs: times.at(-1) ?? null };
}
