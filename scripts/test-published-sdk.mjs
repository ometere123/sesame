/**
 * Runs the SDK integration suite, including the hostile-server unlinkability test, against the
 * package installed from the npm registry instead of the workspace source.
 *
 *   node scripts/test-published-sdk.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, 'packages/sdk/package.json'), 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'saesame-published-'));
const report = {
  kind: 'saesame.published-sdk',
  package: `@saesame/sdk@${version}`,
  startedAt: new Date().toISOString(),
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim(),
  integrity: null,
  tests: [],
  status: 'failed'
};

try {
  writeFileSync(join(work, 'package.json'), '{"private":true,"type":"module"}\n');
  execFileSync('npm', ['install', '--no-audit', '--no-fund', '--save-exact', `@saesame/sdk@${version}`], { cwd: work, stdio: 'inherit' });
  report.integrity = JSON.parse(readFileSync(join(work, 'package-lock.json'), 'utf8')).packages['node_modules/@saesame/sdk'].integrity;
  const results = join(work, 'results.json');
  try {
    execFileSync('pnpm', ['exec', 'vitest', 'run', '--config', 'tests/integration/vitest.config.ts', 'tests/integration/sdk.test.ts', '--reporter=json', `--outputFile=${results}`], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, SAESAME_SDK: join(work, 'node_modules/@saesame/sdk/dist/index.js') }
    });
  } finally {
    const run = JSON.parse(readFileSync(results, 'utf8'));
    report.tests = run.testResults.flatMap((file) => file.assertionResults.map((t) => ({ name: t.title, status: t.status })));
    report.status = run.success ? 'passed' : 'failed';
  }
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(root, 'evidence/public/published-sdk.json'), `${JSON.stringify(report, null, 2)}\n`);
  rmSync(work, { recursive: true, force: true });
  console.log(`${report.package}: ${report.status} (${report.tests.filter((t) => t.status === 'passed').length}/${report.tests.length})`);
}
process.exit(report.status === 'passed' ? 0 : 1);
