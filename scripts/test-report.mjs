// pnpm test:report: runs the unit, integration and contract suites and records what happened in
// evidence/public/tests.json. Counts come from the runners' own JSON output.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';

const REPORT = 'evidence/public/tests.json';
const INTEGRATION = 'tests/integration/';

const git = (...args) => execFileSync('git', args).toString().trim();
/** What a command printed. Its result is read from that, so the exit code adds nothing. */
const run = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    const out = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.on('error', reject);
    child.on('close', () => resolve(Buffer.concat(out).toString()));
  });
const json = (text) => JSON.parse(text.slice(text.indexOf('{')));

/** How long each file took in the last report, so that the longest can start first. */
const last = new Map((existsSync(REPORT) ? JSON.parse(readFileSync(REPORT, 'utf8')).suites : []).flatMap((s) => (s.files ?? []).map((f) => [f.file, f.seconds])));

/** With `files`, each runs in a process of its own, as many at once as there are processors. Every file has its own chain port. */
async function vitest(name, args, command, files) {
  const work = files ? [...files].sort((a, b) => (last.get(b) ?? Infinity) - (last.get(a) ?? Infinity)) : [null];
  const results = [];
  const worker = async () => {
    for (let file = work.shift(); file !== undefined; file = work.shift()) results.push(json(await run('npx', ['vitest', 'run', ...args, ...(file ? [file] : []), '--reporter=json'])));
  };
  await Promise.all(Array.from({ length: files ? Math.min(4, availableParallelism()) : 1 }, worker));
  const sum = (key) => results.reduce((n, r) => n + (r[key] ?? 0), 0);
  // A file that fails to load reports no tests of its own, and must not pass unnoticed.
  const broken = results.flatMap((r) => r.testResults.filter((f) => f.status === 'failed' && f.assertionResults.length === 0));
  for (const file of broken) console.log(`${file.name}: ${file.message}`);
  return {
    name,
    command,
    passed: sum('numPassedTests'),
    failed: sum('numFailedTests') + broken.length,
    skipped: sum('numPendingTests') + sum('numTodoTests'),
    ...(files
      ? { files: results.flatMap((r) => r.testResults).map((f) => ({ file: f.name.replace(`${process.cwd()}/`, ''), seconds: Math.round((f.endTime - f.startTime) / 1000) })).sort((a, b) => a.file.localeCompare(b.file)) }
      : {}),
    tests: results
      .flatMap((r) => r.testResults)
      .flatMap((file) => file.assertionResults.map((a) => ({ file: file.name.replace(`${process.cwd()}/`, ''), name: a.fullName.trim(), status: a.status, ...(a.status === 'failed' ? { message: a.failureMessages?.[0]?.slice(0, 600) } : {}) })))
      .sort((a, b) => a.file.localeCompare(b.file))
  };
}

async function forge() {
  const out = await run('pnpm', ['--filter', '@saesame/contracts', 'exec', 'forge', 'test', '--json']);
  const tests = Object.entries(json(out)).flatMap(([suite, body]) =>
    Object.entries(body.test_results).map(([name, r]) => ({ file: `packages/contracts/${suite.split(':')[0]}`, name, status: r.status === 'Success' ? 'passed' : r.status === 'Skipped' ? 'skipped' : 'failed' }))
  );
  const count = (status) => tests.filter((t) => t.status === status).length;
  return { name: 'contracts', command: 'pnpm contracts:test', passed: count('passed'), failed: count('failed'), skipped: count('skipped'), tests };
}

const report = {
  kind: 'saesame.tests',
  generatedAt: new Date().toISOString(),
  commit: process.env.GITHUB_SHA ?? git('rev-parse', 'HEAD'),
  workingTreeClean: git('status', '--porcelain', '--', 'apps', 'packages', 'tests', 'scripts') === '',
  runner: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local',
  node: process.version,
  suites: await Promise.all([vitest('unit', [], 'pnpm test'), vitest('integration', ['--config', 'tests/integration/vitest.config.ts'], 'pnpm test:integration', readdirSync(INTEGRATION).filter((f) => f.endsWith('.test.ts')).map((f) => INTEGRATION + f)), forge()])
};
const failed = report.suites.reduce((n, s) => n + s.failed, 0);
const passed = report.suites.reduce((n, s) => n + s.passed, 0);
report.status = failed === 0 && report.suites.every((s) => s.passed > 0) ? 'passed' : 'failed';
mkdirSync('evidence/public', { recursive: true });
writeFileSync(REPORT, `${JSON.stringify(report, null, 1)}\n`);
for (const t of report.suites.flatMap((s) => s.tests.filter((t) => t.status === 'failed'))) console.log(`failed: ${t.file}: ${t.name}\n${t.message ?? ''}`);
for (const s of report.suites) console.log(`${s.name.padEnd(12)} ${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped`);
console.log(`${report.status}: ${passed} passed, ${failed} failed`);
process.exit(report.status === 'passed' ? 0 : 1);
