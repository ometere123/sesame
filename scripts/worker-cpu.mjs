/**
 * Summarises Worker CPU time from a `wrangler tail --format json` capture into the public evidence.
 *
 *   (cd apps/api && npx wrangler tail saesame-api --format json > /tmp/tail.json)   # in one shell
 *   pnpm test:load                                                                  # in another
 *   node scripts/worker-cpu.mjs /tmp/tail.json
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
if (!file || !existsSync(file)) throw new Error('usage: node scripts/worker-cpu.mjs <tail.json>');
const text = readFileSync(file, 'utf8');

// The tail prints one pretty-printed JSON object after another.
const events = [];
let depth = 0;
let start = -1;
let quoted = false;
for (let i = 0; i < text.length; i++) {
  const c = text[i];
  if (quoted) {
    if (c === '\\') i++;
    else if (c === '"') quoted = false;
  } else if (c === '"' && depth) quoted = true;
  else if (c === '{') {
    if (!depth++) start = i;
  } else if (c === '}' && depth && !--depth) {
    try {
      events.push(JSON.parse(text.slice(start, i + 1)));
    } catch {
      // Not an event: the tail also prints notices.
    }
  }
}

// Identifiers are removed before anything is grouped or written.
function route(event) {
  if (event.event?.queue) return 'queue consumer';
  const request = event.event?.request;
  if (!request) return 'other';
  const path = new URL(request.url).pathname
    .replace(/0x[0-9a-fA-F]{64}/g, ':id')
    .replace(/\/(sessions|redemptions)\/[^/]+/, '/$1/:id')
    .replace(/\/snapshots\/\d+/, '/snapshots/:epoch');
  return `${request.method} ${path}`;
}
const groups = new Map();
for (const event of events) {
  const name = route(event);
  if (!groups.has(name)) groups.set(name, []);
  groups.get(name).push(event.cpuTime ?? 0);
}
const routes = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([name, times]) => {
  times.sort((a, b) => a - b);
  const at = (q) => times[Math.min(times.length - 1, Math.floor(times.length * q))];
  return { route: name, count: times.length, p50: at(0.5), p95: at(0.95), max: times.at(-1), over10ms: times.filter((t) => t > 10).length };
});
const load = existsSync('evidence/public/load.json') ? JSON.parse(readFileSync('evidence/public/load.json', 'utf8')) : null;
const report = {
  kind: 'saesame.worker.cpu',
  source: `wrangler tail on the deployed Worker while pnpm test:load drove it with ${load?.visitors ?? '?'} concurrent visitors`,
  recordedAt: load?.finishedAt ?? new Date().toISOString(),
  commit: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(),
  plan: 'Workers Free. Verified 2026-12-22: deploying with limits.cpu_ms is refused with API error 100328, "CPU limits are not supported for the Free plan".',
  unit: 'ms of CPU per invocation',
  workersFreeLimitMs: 10,
  invocations: events.length,
  notOk: events.filter((e) => e.outcome !== 'ok').length,
  note: 'Routes whose work includes hashing a group or signing a transaction can use more than the Free limit of 10 ms. Cloudflare tolerates occasional overruns; a Worker that exceeds it persistently can be stopped with error 1102. Under sustained heavy load the remedy is Workers Paid.',
  routes
};
writeFileSync('evidence/public/worker-cpu.json', `${JSON.stringify(report, null, 2)}\n`);
console.log(`${report.invocations} invocations, ${report.notOk} not ok`);
console.table(routes);
