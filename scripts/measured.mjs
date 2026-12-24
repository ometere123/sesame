// Waiting times the application quotes, taken from recorded runs so that the wording cannot drift.
import { existsSync, readFileSync } from 'node:fs';

/** @param {string} dir */
export function measured(dir) {
  const read = (name) => (existsSync(`${dir}/${name}`) ? JSON.parse(readFileSync(`${dir}/${name}`, 'utf8')) : null);
  const demos = ['e2e-demo.json', 'e2e-mobile.json'].map(read).filter((r) => r?.status === 'passed' && r.session?.steps?.every((s) => s.ok));
  const named = (report, name) => report?.steps?.find((s) => s.name === name && s.ok)?.ms;
  const tunnels = [
    ...demos.map((r) => r.session.steps.find((s) => s.step === 'connect').ms),
    named(read('e2e-live.json'), 'build nym tunnel'),
    named(read('e2e-consumer.json'), 'build nym tunnel'),
    read('routing-benchmark.json')?.coldTunnelSetupMs,
    read('preflight-nym.json')?.coldTunnelSetup?.ms
  ].filter((ms) => typeof ms === 'number');
  const totals = demos.map((r) => r.session.steps.reduce((sum, s) => sum + s.ms, 0));
  const range = (values) => (values.length ? { runs: values.length, minMs: Math.min(...values), maxMs: Math.max(...values) } : null);
  const cold = read('cold-starts.json')?.summary;
  return { tunnel: range(tunnels), demo: range(totals), cold: cold ? { attempts: cold.attempts, failed: cold.failed, medianMs: cold.medianMs, p95Ms: cold.p95Ms } : null };
}
