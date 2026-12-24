/**
 * Guided setup of your own Saesame service on BNB testnet, in your own Cloudflare account.
 *
 *   pnpm selfhost --name harbour --web https://harbour-access.vercel.app --dry-run
 *   pnpm selfhost --name harbour --web https://harbour-access.vercel.app
 *   pnpm selfhost --name harbour --relay https://harbour-relay.vercel.app      (once the relay is up)
 *
 * It checks what is needed, creates what is missing and says what is left to do. Run it as often as
 * you like: whatever exists is kept, and no secret that exists is replaced.
 *
 * - It only touches things called <name>-api, <name>-db, <name>-content and <name>-jobs. If one of
 *   them exists and this directory does not remember making it, it stops.
 * - Secrets are made here and handed to wrangler through a pipe. None is printed or put on a command
 *   line. One is also written to a file for you, readable by you alone: the owner's access key.
 * - It sends no transaction. The contracts on BNB testnet are shared: a group belongs to whoever
 *   signs for it, and your service signs with its own key.
 * - Everything it remembers is in .selfhost/<name>/, which git ignores.
 */
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const api = join(root, 'apps/api');
const SECRETS = ['RELAYER_PRIVATE_KEY', 'ISSUER_SIGNING_KEY', 'CAPABILITY_SIGNING_PRIVATE_KEY', 'ADMIN_AUTH_SECRET', 'RELAY_TOKEN'];

const say = (mark, text) => console.log(`${mark.padEnd(5)} ${text}`);
const stop = (text) => {
  say('STOP', text);
  process.exit(1);
};

let options;
try {
  options = parseArgs({ options: { name: { type: 'string' }, web: { type: 'string' }, relay: { type: 'string' }, budget: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } } }).values;
} catch (error) {
  stop(error.message);
}
const { name, 'dry-run': dryRun } = options;
if (!name || !/^[a-z][a-z0-9-]{2,29}$/.test(name)) stop('Give your service a name of 3 to 30 small letters, digits and dashes: --name harbour');
if (name === 'saesame') stop('That is the name of the original service. Choose your own.');
const origin = (value, flag) => {
  let url;
  try {
    url = new URL(value);
  } catch {
    stop(`${flag} is not an address: ${value}`);
  }
  if (url.protocol !== 'https:') stop(`${flag} has to start with https://`);
  return url.origin;
};

const home = join(process.env.SAESAME_SELFHOST_DIR ?? join(root, '.selfhost'), name);
const STATE = join(home, 'state.json');
const CONFIG = join(home, 'wrangler.json');
const OWNER_KEY = join(home, 'owner-access-key.txt');
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { made: [] };
if (options.web) state.web = origin(options.web, '--web');
if (options.relay) state.relays = [...new Set([...(state.relays ?? []), origin(options.relay, '--relay')])];
if (options.budget) {
  if (!/^(0|[1-9]\d?)(\.\d{1,18})?$/.test(options.budget)) stop('--budget is an amount of tBNB, such as 0.1');
  state.budget = options.budget;
}
const save = () => {
  if (dryRun) return;
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFileSync(STATE, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
};

/* --- 1. what is needed --- */

console.log(`\nSaesame on BNB testnet: ${name}${dryRun ? ' (dry run: nothing is created or changed)' : ''}\n\nWhat is needed`);
if (Number(process.versions.node.split('.')[0]) < 22) stop(`Node 22 or later. This is ${process.versions.node}.`);
say('ok', `Node ${process.versions.node}`);
const wranglerPath = process.env.SAESAME_WRANGLER ?? join(api, 'node_modules/.bin/wrangler');
if (!existsSync(wranglerPath) || !existsSync(join(root, 'packages/types/dist')) && !existsSync(join(root, 'packages/types/src'))) stop('Run "pnpm install" first.');
say('ok', 'Packages installed');

const wrangler = (args, input) =>
  spawnSync(wranglerPath, args, { cwd: api, encoding: 'utf8', input: input ?? '', maxBuffer: 32 * 1024 * 1024, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
/** What wrangler says when it fails. Its input, which may be a secret, is never in it. */
const must = (what, args, input) => {
  const result = wrangler(args, input);
  if (result.status !== 0) stop(`${what} failed. wrangler says:\n${(result.stderr || result.stdout).trim().split('\n').slice(-8).join('\n')}`);
  return result.stdout;
};
const jsonIn = (text) => JSON.parse(text.slice(text.search(/[[{]/)));

const account = wrangler(['whoami', '--json']);
if (account.status !== 0) stop('Not signed in to Cloudflare. Run "pnpm --filter @saesame/api exec wrangler login", then this again.');
const accounts = jsonIn(account.stdout).accounts ?? [];
if (accounts.length > 1 && !process.env.CLOUDFLARE_ACCOUNT_ID) stop('You can use several Cloudflare accounts. Set CLOUDFLARE_ACCOUNT_ID to the one you mean.');
say('ok', 'Signed in to Cloudflare');

const shipped = readFileSync(join(api, 'wrangler.jsonc'), 'utf8');
const value = (key) => new RegExp(`"${key}": "([^"]*)"`).exec(shipped)[1];
const RPC = process.env.BSC_TESTNET_RPC_URL ?? value('BSC_TESTNET_RPC_URL');
const { createPublicClient, http, keccak256, formatEther, parseEther } = await import(createRequire(join(api, 'package.json')).resolve('viem'));
const { generatePrivateKey, privateKeyToAccount } = await import(createRequire(join(api, 'package.json')).resolve('viem/accounts'));
const chain = createPublicClient({ transport: http(RPC) });
const contracts = { registry: value('GATE_REGISTRY_ADDRESS'), actionGate: value('ACTION_GATE_ADDRESS'), verifier: value('SEMAPHORE_VERIFIER_ADDRESS') };
try {
  if ((await chain.getChainId()) !== 97) stop(`${RPC} is not BNB testnet`);
  const hashes = Object.fromEntries(value('CONTRACT_CODE_HASHES').split(',').map((pair) => pair.split('=')));
  for (const [key, address] of Object.entries(contracts)) {
    const code = await chain.getCode({ address });
    if (!code || keccak256(code) !== hashes[key]) stop(`The ${key} contract at ${address} is not the one this source describes`);
  }
} catch (error) {
  stop(`BNB testnet cannot be read through ${new URL(RPC).host} (${error.name})`);
}
say('ok', 'BNB testnet answers, and the shared contracts are the ones in this source');
if (!state.web) stop('Say where your web application will be: --web https://your-project.vercel.app');

/* --- 2. what is there --- */

console.log('\nCloudflare');
const names = { worker: `${name}-api`, db: `${name}-db`, bucket: `${name}-content`, queue: `${name}-jobs`, dead: `${name}-jobs-dlq` };
const databases = jsonIn(must('Reading your databases', ['d1', 'list', '--json']));
const has = (text, word) => new RegExp(`(^|[^a-z0-9-])${word}([^a-z0-9-]|$)`, 'm').test(text);
const buckets = must('Reading your buckets', ['r2', 'bucket', 'list']);
let queues = '';
for (let page = 1; page <= 20; page++) {
  const text = must('Reading your queues', ['queues', 'list', '--page', String(page)]);
  queues += `${text}\n`;
  if (!/[0-9a-f]{32}/.test(text)) break;
}
const secretList = wrangler(['secret', 'list', '--name', names.worker, '--format', 'json']);
const workerExists = secretList.status === 0;
if (!workerExists && !/not found|does not exist|10007/i.test(`${secretList.stderr}${secretList.stdout}`)) stop(`Reading the secrets of ${names.worker} failed. Nothing was changed.`);
const secrets = new Set(workerExists ? jsonIn(secretList.stdout).map((s) => s.name) : []);
const found = {
  [names.db]: databases.some((d) => d.name === names.db),
  [names.bucket]: has(buckets, names.bucket),
  [names.queue]: has(queues, names.queue),
  [names.dead]: has(queues, names.dead),
  [names.worker]: workerExists
};
const strangers = Object.entries(found).filter(([thing, there]) => there && !state.made.includes(thing)).map(([thing]) => thing);
if (strangers.length) stop(`${strangers.join(', ')} already exists in your account, and this directory did not make it. Choose another --name. Nothing was changed.`);

/** Notes the intention first, so that a run that dies in between is recognised by the next one. */
const make = (thing, kind, args) => {
  if (found[thing]) return say('kept', `${kind} ${thing}`);
  if (dryRun) return say('would', `create the ${kind} ${thing}`);
  state.made.push(thing);
  save();
  must(`Creating ${thing}`, args);
  say('made', `${kind} ${thing}`);
};
make(names.db, 'database', ['d1', 'create', names.db]);
make(names.bucket, 'private bucket', ['r2', 'bucket', 'create', names.bucket]);
make(names.queue, 'queue', ['queues', 'create', names.queue]);
make(names.dead, 'queue', ['queues', 'create', names.dead]);

/* --- 3. the service --- */

const databaseId = dryRun
  ? (databases.find((d) => d.name === names.db)?.uuid ?? '00000000-0000-0000-0000-000000000000')
  : jsonIn(must('Reading your databases', ['d1', 'list', '--json'])).find((d) => d.name === names.db).uuid;
const config = {
  name: names.worker,
  main: join(api, 'src/index.ts'),
  compatibility_date: value('compatibility_date'),
  workers_dev: true,
  preview_urls: false,
  // Request logs would hold client addresses and paths, so they stay off.
  observability: { enabled: false },
  triggers: { crons: ['* * * * *', '*/5 * * * *', '23 * * * *'] },
  d1_databases: [{ binding: 'DB', database_name: names.db, database_id: databaseId, migrations_dir: join(api, 'migrations') }],
  r2_buckets: [{ binding: 'CONTENT', bucket_name: names.bucket }],
  queues: {
    producers: [{ binding: 'JOBS', queue: names.queue }],
    consumers: [{ queue: names.queue, max_batch_size: 10, max_batch_timeout: 0, max_concurrency: 1, max_retries: 3, retry_delay: 10, dead_letter_queue: names.dead }]
  },
  vars: {
    BSC_TESTNET_RPC_URL: RPC,
    SCHEDULER_DRIVER: 'cloudflare',
    RELAYER_RPC_ROUTE: 'mixnet',
    RELAY_URL: (state.relays ?? []).map((url) => `${url}/rpc`).join(','),
    RELAYER_MAX_GAS_BUDGET_WEI: parseEther(state.budget ?? '0.1').toString(),
    GATE_REGISTRY_ADDRESS: contracts.registry,
    ACTION_GATE_ADDRESS: contracts.actionGate,
    SEMAPHORE_VERIFIER_ADDRESS: contracts.verifier,
    CONTRACT_CODE_HASHES: value('CONTRACT_CODE_HASHES'),
    APP_ALLOWED_ORIGINS: state.web
  }
};
if (dryRun) {
  say('would', `apply the database schema and deploy ${names.worker}`);
} else {
  save();
  writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`);
  must('Applying the database schema', ['d1', 'migrations', 'apply', names.db, '--remote', '--config', CONFIG]);
  say('ok', 'Database schema is up to date');
  if (!found[names.worker]) {
    state.made.push(names.worker);
    save();
  }
  const deployed = must(`Deploying ${names.worker}`, ['deploy', '--config', CONFIG]);
  state.api = /https:\/\/[a-z0-9.-]+\.workers\.dev/.exec(deployed)?.[0] ?? state.api;
  save();
  say(found[names.worker] ? 'kept' : 'made', `service ${names.worker}, now at the version in this directory`);
}

/* --- 4. secrets --- */

console.log('\nSecrets');
const missing = SECRETS.filter((key) => !secrets.has(key));
for (const key of SECRETS.filter((k) => secrets.has(k))) say('kept', key);
if (dryRun) {
  for (const key of missing) say('would', `make ${key}`);
} else if (missing.length) {
  const fresh = {};
  const publicValues = { ...state.public };
  for (const key of missing) {
    if (key === 'RELAYER_PRIVATE_KEY' || key === 'ISSUER_SIGNING_KEY') {
      fresh[key] = generatePrivateKey();
      publicValues[key === 'RELAYER_PRIVATE_KEY' ? 'relayer' : 'issuer'] = privateKeyToAccount(fresh[key]).address;
    } else if (key === 'CAPABILITY_SIGNING_PRIVATE_KEY') {
      fresh[key] = JSON.stringify({ ...generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }), alg: 'EdDSA' });
    } else if (key === 'ADMIN_AUTH_SECRET') {
      // From an earlier run that could not finish, if there is one.
      const token = existsSync(OWNER_KEY) ? readFileSync(OWNER_KEY, 'utf8').trim() : randomBytes(32).toString('base64url');
      writeFileSync(OWNER_KEY, `${token}\n`, { mode: 0o600 });
      fresh[key] = createHash('sha256').update(token).digest('hex');
    } else {
      fresh[key] = randomBytes(48).toString('base64url');
      publicValues.relayTokenSha256 = createHash('sha256').update(fresh[key]).digest('hex');
    }
  }
  // Remembered before they are stored: what is public about a secret cannot be read back later.
  state.public = publicValues;
  save();
  must('Storing the secrets', ['secret', 'bulk', '--name', names.worker, '--config', CONFIG], JSON.stringify(fresh));
  for (const key of missing) say('made', key);
}

/* --- 5. what is left --- */

const lines = (entries) => `${Object.entries(entries).map(([k, v]) => `${k}=${v}`).join('\n')}\n`;
const at = (file) => relative(process.cwd(), join(home, file)) || file;
if (!dryRun) {
  // Public values only. Vercel takes such a file as it is.
  writeFileSync(join(home, 'relay.env'), lines({ RELAYERS: state.public.relayer, RELAY_TOKEN_SHA256: state.public.relayTokenSha256 }));
  writeFileSync(join(home, 'web.env'), lines({
    NEXT_PUBLIC_SAESAME_API_URL: state.api ?? '', NEXT_PUBLIC_SAESAME_RPC_URL: RPC, NEXT_PUBLIC_SAESAME_ISSUER: state.public.issuer,
    NEXT_PUBLIC_SAESAME_RELAYERS: state.public.relayer, NEXT_PUBLIC_SAESAME_SITE: state.web
  }));
}

console.log('\nCheck');
const left = [];
const getJson = async (url) => (await fetch(url, { signal: AbortSignal.timeout(120_000) })).json();
if (!dryRun && state.api) {
  const health = await getJson(`${state.api}/v1/health`).catch(() => null);
  if (health?.data?.chain === 'ok' && health.data.adminConfigured) say('ok', `${state.api} answers and reads the chain`);
  else left.push(`The service does not answer yet. A new address can take a minute: run this again.`);
}
if (state.public?.relayer) {
  const balance = await chain.getBalance({ address: state.public.relayer }).catch(() => null);
  if (balance === null || balance < parseEther('0.02')) left.push(`Send testnet BNB, 0.1 for example, to the paying account ${state.public.relayer}. The faucet is at https://www.bnbchain.org/en/testnet-faucet`);
  else say('ok', `The paying account holds ${formatEther(balance)} tBNB`);
}
if (!state.relays?.length) {
  left.push(`Make a Vercel project from your copy of this repository with the root directory "relay". Import ${at('relay.env')} as its environment variables and deploy it. Then run this again with --relay https://<that project>.vercel.app`);
}
for (const url of state.relays ?? []) {
  const health = await getJson(`${url}/health?tunnel`).catch(() => null);
  const fits = health?.service === 'saesame-relay' && (!state.public || (health.relayers ?? []).some((a) => a.toLowerCase() === state.public.relayer.toLowerCase()));
  if (fits && health.tunnel === 'ok') say('ok', `${url} reaches BNB testnet through Nym`);
  else left.push(`${url} is not ready: ${!health ? 'it does not answer' : !fits ? `it was built without the values in ${at('relay.env')}` : 'its Nym tunnel did not answer, try again'}.`);
}
const page = await fetch(state.web, { signal: AbortSignal.timeout(20_000) }).then((r) => r.ok, () => false);
if (page) say('ok', `${state.web} answers`);
else left.push(`Make a Vercel project from your copy of this repository with the root directory "apps/web". Import ${at('web.env')} as its environment variables, deploy it, and see that its address is ${state.web}`);

console.log(left.length ? '\nLeft for you' : '\nDone');
left.forEach((text, i) => console.log(`  ${i + 1}. ${text}`));
if (!dryRun) console.log(`\nYour access key as the owner is in ${at('owner-access-key.txt')}. Move it to a password manager and delete the file. Sign in with it at ${state.web}/issuer`);
