// Adds one more relayer key. The key is made here and goes straight into the Worker's secret store:
// it is never printed, written to disk or passed on a command line. Existing keys are kept.
//
//   node scripts/provision-relayer.mjs --dry-run    says what it would do
//   node scripts/provision-relayer.mjs              makes the next of RELAYER_PRIVATE_KEY_2 to _4
//
// Afterwards: commit relay/src/relayers.json, deploy every relay, then send testnet BNB to the address.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const { generatePrivateKey, privateKeyToAccount } = await import(createRequire(at('apps/api/package.json')).resolve('viem/accounts'));
const LIST = at('relay/src/relayers.json');
const SITE = at('apps/web/src/lib/relayers.json');
const dryRun = process.argv.includes('--dry-run');
const wrangler = (args, input) => spawnSync('pnpm', ['exec', 'wrangler', ...args], { cwd: at('apps/api'), encoding: 'utf8', ...(input ? { input } : {}), env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });

const listed = wrangler(['secret', 'list', '--format', 'json']);
if (listed.status !== 0) {
  console.error('wrangler could not list the secrets of saesame-api; nothing was changed');
  process.exit(1);
}
const names = new Set(JSON.parse(listed.stdout.slice(listed.stdout.indexOf('['))).map((s) => s.name));
if (!names.has('RELAYER_PRIVATE_KEY')) {
  console.error('RELAYER_PRIVATE_KEY is missing. Run scripts/provision-secrets.ts first.');
  process.exit(1);
}
const name = ['RELAYER_PRIVATE_KEY_2', 'RELAYER_PRIVATE_KEY_3', 'RELAYER_PRIVATE_KEY_4'].find((n) => !names.has(n));
if (!name) {
  console.log('All four relayer keys exist. Nothing to do.');
  process.exit(0);
}
if (dryRun) {
  console.log(`Would make ${name} and add its address to relay/src/relayers.json. Nothing was changed.`);
  process.exit(0);
}
const key = generatePrivateKey();
const { address } = privateKeyToAccount(key);
// Listed first: if storing the key fails, an address without a key does no harm.
const relayers = [...JSON.parse(readFileSync(LIST, 'utf8')), address];
for (const file of [LIST, SITE]) writeFileSync(file, `${JSON.stringify(relayers, null, 2)}\n`);
if (wrangler(['secret', 'put', name], key).status !== 0) {
  for (const file of [LIST, SITE]) writeFileSync(file, `${JSON.stringify(relayers.slice(0, -1), null, 2)}\n`);
  console.error(`wrangler could not store ${name}; nothing was changed`);
  process.exit(1);
}
console.log(`${name} stored on saesame-api. Its address: ${address}`);
console.log('Next: commit relay/src/relayers.json, deploy every relay, then send testnet BNB to that address.');
