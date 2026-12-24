// scripts/setup.mjs on a pretend Cloudflare account, and its result in the real wrangler, offline.
// It touches no account: every wrangler call goes to fake-wrangler.mjs or has --dry-run or --local.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const code = JSON.parse(readFileSync(new URL('bytecode.json', import.meta.url), 'utf8'));
const { privateKeyToAccount } = await import(createRequire(join(root, 'apps/api/package.json')).resolve('viem/accounts'));
let node;
let rpc;
let work;
let ACCOUNT;

before(async () => {
  // BNB testnet as far as the script asks, with the code that is really there.
  node = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    const { id, method, params } = JSON.parse(text);
    const result = method === 'eth_chainId' ? '0x61' : method === 'eth_getCode' ? code[params[0].toLowerCase()] : method === 'eth_getBalance' ? '0x0' : null;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
  await new Promise((resolve) => node.listen(0, '127.0.0.1', resolve));
  rpc = `http://127.0.0.1:${node.address().port}`;
});
after(() => node.close());
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'saesame-selfhost-'));
  ACCOUNT = join(work, 'account.json');
  write({ signedIn: true, databases: [{ name: 'somebody-elses-db', uuid: 'x' }], buckets: ['photos'], queues: [], workers: { 'other-api': { KEEP: 'me' } } });
});
const write = (account) => writeFileSync(ACCOUNT, JSON.stringify(account));
const account = () => JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const calls = () => (existsSync(`${ACCOUNT}.log`) ? readFileSync(`${ACCOUNT}.log`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const home = (file = '') => join(work, 'selfhost/harbour', file);
const WEB = 'https://harbour.invalid';

const setup = (...args) =>
  new Promise((resolve) => {
    const env = { ...process.env, SAESAME_WRANGLER: join(root, 'tests/selfhost/fake-wrangler.mjs'), SAESAME_SELFHOST_DIR: join(work, 'selfhost'), FAKE_ACCOUNT: ACCOUNT, BSC_TESTNET_RPC_URL: rpc };
    // Nothing in this test may reach the network: names under .invalid and a proxy that is not there.
    for (const key of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'NODE_USE_ENV_PROXY']) delete env[key];
    const run = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(`const real = fetch; globalThis.fetch = (u, i) => (String(u?.url ?? u).startsWith('http://127.0.0.1') ? real(u, i) : Promise.reject(new Error('offline')));`)}`, join(root, 'scripts/setup.mjs'), ...args], { env, cwd: work });
    let out = '';
    run.stdout.on('data', (d) => (out += d));
    run.stderr.on('data', (d) => (out += d));
    run.on('close', (status) => resolve({ status, out }));
  });
const go = (...more) => setup('--name', 'harbour', '--web', WEB, ...more);

test('a dry run says what it would do and changes nothing', async () => {
  const untouched = account();
  const { status, out } = await go('--dry-run');
  assert.equal(status, 0, out);
  assert.match(out, /would +create the database harbour-db/);
  assert.match(out, /would +make ISSUER_SIGNING_KEY/);
  assert.deepEqual(account(), untouched);
  assert.equal(existsSync(join(work, 'selfhost')), false);
  for (const { args } of calls()) assert.match(args.join(' '), /^(whoami|d1 list|r2 bucket list|queues list|secret list)/);
});

test('creates everything, keeps secrets out of the output and the command line, and says what is left', async () => {
  const { status, out } = await go();
  assert.equal(status, 0, out);
  const { databases, buckets, queues, workers } = account();
  assert.ok(databases.some((d) => d.name === 'harbour-db') && buckets.includes('harbour-content'));
  assert.deepEqual(queues, ['harbour-jobs', 'harbour-jobs-dlq']);
  const secrets = workers['harbour-api'];
  assert.deepEqual(Object.keys(secrets).sort(), ['ADMIN_AUTH_SECRET', 'CAPABILITY_SIGNING_PRIVATE_KEY', 'ISSUER_SIGNING_KEY', 'RELAYER_PRIVATE_KEY', 'RELAY_TOKEN']);
  assert.notEqual(secrets.RELAYER_PRIVATE_KEY, secrets.ISSUER_SIGNING_KEY);
  const key = readFileSync(home('owner-access-key.txt'), 'utf8').trim();
  assert.equal(statSync(home('owner-access-key.txt')).mode & 0o777, 0o600);
  assert.equal(createHash('sha256').update(key).digest('hex'), secrets.ADMIN_AUTH_SECRET);

  const seen = [out, ...calls().map((c) => c.args.join(' ')), ...['state.json', 'wrangler.json', 'relay.env', 'web.env'].map((f) => readFileSync(home(f), 'utf8'))].join('\n');
  for (const secret of [key, secrets.RELAYER_PRIVATE_KEY, secrets.ISSUER_SIGNING_KEY, secrets.RELAY_TOKEN, JSON.parse(secrets.CAPABILITY_SIGNING_PRIVATE_KEY).d]) {
    assert.equal(seen.includes(secret) || seen.includes(secret.replace('0x', '')), false);
  }
  const relayer = privateKeyToAccount(secrets.RELAYER_PRIVATE_KEY).address;
  assert.ok(readFileSync(home('relay.env'), 'utf8').includes(`RELAYERS=${relayer}\nRELAY_TOKEN_SHA256=${createHash('sha256').update(secrets.RELAY_TOKEN).digest('hex')}`));
  assert.ok(readFileSync(home('web.env'), 'utf8').includes(`NEXT_PUBLIC_SAESAME_ISSUER=${privateKeyToAccount(secrets.ISSUER_SIGNING_KEY).address}`));
  assert.match(out, new RegExp(`Send testnet BNB.*${relayer}`));
  assert.match(out, /root directory "relay"/);
  assert.match(out, /root directory "apps\/web"/);
  // Nothing else in the account was touched.
  assert.deepEqual(workers['other-api'], { KEEP: 'me' });
});

test('a second run keeps every resource and every secret', async () => {
  await go();
  const first = account();
  const state = readFileSync(home('state.json'), 'utf8');
  const { status, out } = await setup('--name', 'harbour', '--relay', 'https://harbour-relay.invalid');
  assert.equal(status, 0, out);
  const second = account();
  assert.deepEqual(second.workers, first.workers);
  assert.deepEqual([second.databases, second.buckets, second.queues], [first.databases, first.buckets, first.queues]);
  assert.match(out, /kept +ISSUER_SIGNING_KEY/);
  assert.match(out, /harbour-relay\.invalid is not ready: it does not answer/);
  assert.equal(JSON.parse(readFileSync(home('wrangler.json'), 'utf8')).vars.RELAY_URL, 'https://harbour-relay.invalid/rpc');
  assert.deepEqual(JSON.parse(readFileSync(home('state.json'), 'utf8')).public, JSON.parse(state).public);
});

for (const step of ['queues create harbour-jobs-dlq', 'd1 migrations', 'deploy', 'secret bulk']) {
  test(`goes on after "${step}" failed`, async () => {
    write({ ...account(), failOnce: step });
    const broken = await go();
    assert.equal(broken.status, 1);
    assert.match(broken.out, /STOP .*failed/);
    const again = await go();
    assert.equal(again.status, 0, again.out);
    const { workers, queues, databases } = account();
    assert.equal(Object.keys(workers['harbour-api']).length, 5);
    assert.equal(queues.length, 2);
    assert.equal(databases.filter((d) => d.name === 'harbour-db').length, 1);
    // What the files say belongs to the secrets that were stored in the end.
    const state = JSON.parse(readFileSync(home('state.json'), 'utf8')).public;
    assert.equal(state.issuer, privateKeyToAccount(workers['harbour-api'].ISSUER_SIGNING_KEY).address);
    assert.equal(createHash('sha256').update(readFileSync(home('owner-access-key.txt'), 'utf8').trim()).digest('hex'), workers['harbour-api'].ADMIN_AUTH_SECRET);
  });
}

test('stops before touching something it did not make, and refuses the original service', async () => {
  const mine = { ...account(), workers: { 'harbour-api': { ISSUER_SIGNING_KEY: 'theirs' } } };
  write(mine);
  const { status, out } = await go();
  assert.equal(status, 1);
  assert.match(out, /harbour-api already exists in your account/);
  assert.deepEqual(account(), mine);
  assert.equal((await setup('--name', 'saesame', '--web', WEB)).status, 1);
  assert.equal((await setup('--name', '../x', '--web', WEB)).status, 1);
  assert.equal((await setup('--name', 'harbour', '--web', 'http://harbour.invalid')).status, 1);
});

test('stops when nobody is signed in or no web address is known', async () => {
  assert.match((await setup('--name', 'harbour')).out, /STOP .*--web/);
  write({ ...account(), signedIn: false });
  assert.match((await go()).out, /STOP .*Not signed in/);
});

test('the real wrangler accepts the settings it writes, and the schema applies', async () => {
  await go();
  const real = (...args) => spawnSync(join(root, 'apps/api/node_modules/.bin/wrangler'), args, { cwd: join(root, 'apps/api'), encoding: 'utf8', env: { ...process.env, CLOUDFLARE_API_TOKEN: '', WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  const bundle = real('deploy', '--dry-run', '--outdir', join(work, 'out'), '--config', home('wrangler.json'));
  assert.equal(bundle.status, 0, bundle.stderr);
  assert.match(bundle.stdout, /harbour-db/);
  const schema = real('d1', 'migrations', 'apply', 'harbour-db', '--local', '--persist-to', join(work, 'd1'), '--config', home('wrangler.json'));
  assert.equal(schema.status, 0, schema.stderr);
  assert.match(schema.stdout, /0009_websites\.sql/);
  rmSync(work, { recursive: true, force: true });
});
