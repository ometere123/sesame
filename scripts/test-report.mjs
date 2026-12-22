// pnpm test:report: runs the unit, integration and contract suites and records what happened in
// evidence/public/tests.json. Counts come from the runners' own JSON output.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args).toString().trim();
const run = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 26, ...options });
const json = (text) => JSON.parse(text.slice(text.indexOf('{')));

function vitest(name, args, command) {
  const result = json(run('npx', ['vitest', 'run', ...args, '--reporter=json']).stdout);
  return {
    name,
    command,
    passed: result.numPassedTests,
    failed: result.numFailedTests,
    skipped: result.numPendingTests + (result.numTodoTests ?? 0),
    tests: result.testResults.flatMap((file) => file.assertionResults.map((a) => ({ file: file.name.replace(`${process.cwd()}/`, ''), name: a.fullName.trim(), status: a.status })))
  };
}

function forge() {
  const out = run('pnpm', ['--filter', '@saesame/contracts', 'exec', 'forge', 'test', '--json']).stdout;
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
  suites: [vitest('unit', [], 'pnpm test'), vitest('integration', ['--config', 'tests/integration/vitest.config.ts'], 'pnpm test:integration'), forge()]
};
const failed = report.suites.reduce((n, s) => n + s.failed, 0);
const passed = report.suites.reduce((n, s) => n + s.passed, 0);
report.status = failed === 0 && report.suites.every((s) => s.passed > 0) ? 'passed' : 'failed';
mkdirSync('evidence/public', { recursive: true });
writeFileSync('evidence/public/tests.json', `${JSON.stringify(report, null, 1)}\n`);
for (const s of report.suites) console.log(`${s.name.padEnd(12)} ${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped`);
console.log(`${report.status}: ${passed} passed, ${failed} failed`);
process.exit(report.status === 'passed' ? 0 : 1);
