/**
 * Installs the SDK into a copy of the example host outside this repository, using npm and no
 * workspace aliases, then type-checks, builds and exercises its fail-closed behaviour.
 *
 *   pnpm test:external-sdk              packs the SDK from source and installs the tarball
 *   pnpm test:external-sdk --registry   installs the published version from npm
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const fromRegistry = process.argv.includes('--registry');
const work = mkdtempSync(join(tmpdir(), 'saesame-consumer-'));
const app = join(work, 'app');
const report = {
  kind: 'saesame.external-sdk',
  source: fromRegistry ? 'npm registry' : 'packed tarball',
  startedAt: new Date().toISOString(),
  node: process.version,
  commit: process.env.GITHUB_SHA ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim(),
  tarball: null,
  steps: [],
  status: 'failed'
};

function run(name, command, args, cwd = app) {
  const started = Date.now();
  try {
    const out = execFileSync(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    report.steps.push({ name, command: `${command} ${args.join(' ')}`.replaceAll(work, '<tmp>'), ok: true, ms: Date.now() - started });
    console.log(`ok   ${name}`);
    return out;
  } catch (error) {
    report.steps.push({ name, ok: false, ms: Date.now() - started });
    console.log(`FAIL ${name}\n${error.stdout}\n${error.stderr}`);
    throw error;
  }
}

try {
  cpSync(join(root, 'examples/external-host'), app, { recursive: true, filter: (src) => !/(node_modules|dist|public\/artifacts)$/.test(src) });

  const { version } = JSON.parse(readFileSync(join(root, 'packages/sdk/package.json'), 'utf8'));
  let spec = `@saesame/sdk@${version}`;
  if (!fromRegistry) {
    run('build the SDK', 'pnpm', ['--filter', '@saesame/sdk', 'build'], root);
    run('pack the SDK', 'pnpm', ['--filter', '@saesame/sdk', 'pack', '--pack-destination', work], root);
    const file = readdirSync(work).find((f) => f.endsWith('.tgz'));
    report.tarball = { file, sha256: createHash('sha256').update(readFileSync(join(work, file))).digest('hex') };
    spec = join(work, file);
  }
  run('npm install, outside the repository', 'npm', ['install', '--no-audit', '--no-fund', '--save-exact', spec]);

  const installed = JSON.parse(readFileSync(join(app, 'node_modules/@saesame/sdk/package.json'), 'utf8'));
  const internal = Object.entries(installed.dependencies).filter(([n, v]) => n.startsWith('@saesame/') || String(v).startsWith('workspace:'));
  if (internal.length || readdirSync(join(app, 'node_modules/@saesame')).join() !== 'sdk') throw new Error('the package depends on private workspace modules');
  report.installedVersion = installed.version;
  report.steps.push({ name: 'no private or workspace dependencies', ok: true, ms: 0 });

  run('type-check and build the host', 'npm', ['run', 'build']);
  if (!existsSync(join(app, 'dist/index.html'))) throw new Error('no build output');

  writeFileSync(join(app, 'smoke.mjs'), `
import assert from 'node:assert/strict';
import { createPrivacyTransport, createSaesameClient, sealCredential, openCredential, sealRecord, openRecord, newHolderSecret, commitmentOf } from '@saesame/sdk';
const transport = createPrivacyTransport({ allowedOrigins: ['https://api.example', 'https://rpc.example'] });
const client = createSaesameClient({ transport, apiUrl: 'https://api.example', rpcUrl: 'https://rpc.example',
  contracts: { registry: '0x' + '1'.repeat(40), actionGate: '0x' + '2'.repeat(40) }, audience: 'https://host.example', trustedIssuers: [],
  loadArtifacts: async () => { throw new Error('not used'); } });
const gateId = '0x' + '3'.repeat(64);
await assert.rejects(client.readGate(gateId), (e) => e.code === 'TUNNEL_UNAVAILABLE');
await assert.rejects(client.enroll({ invite: 'x', secret: newHolderSecret() }), (e) => e.code === 'TUNNEL_UNAVAILABLE');
await assert.rejects(transport.privacyFetch('https://elsewhere.example/'), (e) => e.code === 'DESTINATION_NOT_ALLOWED');
const secret = newHolderSecret();
const sealed = await sealCredential(secret, 'a long passphrase');
assert.equal(commitmentOf(await openCredential(sealed, 'a long passphrase')), commitmentOf(secret));
await assert.rejects(openCredential(sealed, 'another passphrase'), (e) => e.code === 'BAD_PASSPHRASE');
const record = await sealRecord(secret, { ticketSecret: 'keep me private' });
assert.ok(!JSON.stringify(record).includes('keep me private'));
assert.equal((await openRecord(secret, record)).ticketSecret, 'keep me private');
console.log('fail-closed, backup and receipt checks passed');
`);
  run('fail closed without a tunnel, seal and open a backup and a receipt', 'node', ['smoke.mjs']);
  report.status = 'passed';
} finally {
  report.finishedAt = new Date().toISOString();
  mkdirSync(join(root, 'evidence/public'), { recursive: true });
  writeFileSync(join(root, `evidence/public/external-sdk${fromRegistry ? '-registry' : ''}.json`), `${JSON.stringify(report, null, 2)}\n`);
  rmSync(work, { recursive: true, force: true });
  console.log(report.status);
}
