// The Nym relays the Worker uses, from RELAY_URL in apps/api/wrangler.jsonc.
//
//   node scripts/relays.mjs                                        checks each one
//   node scripts/relays.mjs --add https://second-relay.example     checks it, then adds it to RELAY_URL
//
// A relay is sent the Worker's bearer token, so an address is only added once it has shown that it
// is this relay, for these contracts and relayer keys, with a working Nym tunnel.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const CONFIG = at('apps/api/wrangler.jsonc');
const text = readFileSync(CONFIG, 'utf8');
const value = (name) => new RegExp(`"${name}": "([^"]*)"`).exec(text)[1];
const urls = value('RELAY_URL').split(',').map((url) => url.trim());
const relayers = JSON.parse(readFileSync(at('relay/src/relayers.json'), 'utf8')).map((a) => a.toLowerCase());
const contracts = { registry: value('GATE_REGISTRY_ADDRESS'), actionGate: value('ACTION_GATE_ADDRESS'), verifier: value('SEMAPHORE_VERIFIER_ADDRESS') };

async function check(url) {
  const { origin } = new URL(url);
  if (!origin.startsWith('https://')) return ['the address is not https'];
  try {
    const response = await fetch(`${origin}/health?tunnel`, { signal: AbortSignal.timeout(120_000) });
    const health = await response.json();
    const known = new Set((health.relayers ?? []).map((a) => a.toLowerCase()));
    return [
      health.service !== 'saesame-relay' || health.route !== 'nym-mixnet' ? 'this is not a Saesame relay' : null,
      Object.entries(contracts).some(([name, address]) => health.contracts?.[name]?.toLowerCase() !== address.toLowerCase()) ? 'it was built for other contracts' : null,
      relayers.some((a) => !known.has(a)) ? 'it does not list every relayer key: deploy it from this commit' : null,
      health.tunnel !== 'ok' || health.chainId !== 97 ? 'its Nym tunnel did not reach BNB testnet' : null
    ].filter(Boolean);
  } catch (error) {
    return [`no answer (${error.name})`];
  }
}

const adding = process.argv.indexOf('--add');
const target = adding > 0 ? new URL('/rpc', process.argv[adding + 1]).href : null;
let failed = false;
for (const url of target ? [target] : urls) {
  const problems = await check(url);
  failed ||= problems.length > 0;
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${url}${problems.length ? `: ${problems.join('; ')}` : ''}`);
}
if (failed) process.exit(1);
if (target && !urls.includes(target)) {
  writeFileSync(CONFIG, text.replace(/"RELAY_URL": "[^"]*"/, `"RELAY_URL": "${[...urls, target].join(',')}"`));
  console.log('Added to RELAY_URL in apps/api/wrangler.jsonc. It takes effect with the next Worker deployment.');
}
