// pnpm evidence:verify: independently checks the published evidence. Hashes against the manifest,
// the benchmark summary recomputed from its raw samples, every transaction and contract read back
// from BNB testnet, and no unmasked address anywhere. --offline skips the chain and says so.
import { existsSync, readFileSync } from 'node:fs';
import { summarise, summariseConnections as summary } from '../tests/routing/stats.mjs';
import { codeHash, DIR, PUBLIC_COPY, rawIpAddresses, receipt, sha256 } from './evidence-lib.mjs';

const offline = process.argv.includes('--offline');
let failures = 0;
let skipped = 0;
const check = (ok, what) => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};
const read = (name) => JSON.parse(readFileSync(`${DIR}/${name}`, 'utf8'));

const manifest = read('manifest.json');
for (const file of manifest.files) {
  const bytes = readFileSync(`${DIR}/${file.name}`);
  check(sha256(bytes) === file.sha256 && bytes.length === file.bytes, `hash ${file.name}`);
  check(rawIpAddresses(bytes.toString()).length === 0, `no unmasked address in ${file.name}`);
  check(existsSync(`${PUBLIC_COPY}/${file.name}`) && sha256(readFileSync(`${PUBLIC_COPY}/${file.name}`)) === file.sha256, `download copy of ${file.name} is identical`);
}

if (manifest.files.some((f) => f.name === 'routing-benchmark.json')) {
  const bench = read('routing-benchmark.json');
  check(JSON.stringify(summarise(bench.samples)) === JSON.stringify(bench.summary), `benchmark summary recomputed from ${bench.samples.length} samples`);
  for (const flow of ['F1', 'F4', 'F5']) {
    for (const route of ['nym', 'direct']) {
      const ok = bench.summary.filter((r) => r.flow === flow && r.route === route).some((r) => r.ok >= Math.ceil(bench.trials * 0.95));
      check(ok, `${flow} measured over ${route}`);
    }
  }
  check(bench.sourceIp.differ === true, 'the service sees a different address over Nym than directly');
} else check(false, 'routing benchmark is recorded');

if (manifest.files.some((f) => f.name === 'cold-starts.json')) {
  const cold = read('cold-starts.json');
  check(JSON.stringify(summary(cold.samples)) === JSON.stringify(cold.summary), `cold connection summary recomputed from ${cold.samples.length} samples`);
}

for (const name of ['bypass.json', 'e2e-live.json', 'e2e-demo.json', 'e2e-consumer.json', 'tests.json', 'external-sdk.json']) {
  check(manifest.files.some((f) => f.name === name && f.status === 'passed'), `${name} records a pass`);
}

const chain = read('chain.json');
if (offline) {
  skipped = chain.transactions.length + chain.contracts.length;
  console.log(`SKIPPED ${skipped} on-chain checks (--offline)`);
} else {
  for (const c of chain.contracts) check((await codeHash(c.address)) === c.recordedCodeHash, `code of ${c.name} matches the deployment record`);
  for (const t of chain.transactions) {
    const found = await receipt(t.hash);
    check(found?.status === 'success' && found.block === t.receipt?.block, `${t.purpose} ${t.hash.slice(0, 12)}… succeeded in block ${found?.block ?? '?'}`);
  }
}
console.log(`\n${failures === 0 ? 'verified' : `${failures} check(s) failed`}${skipped ? `, ${skipped} skipped` : ''}`);
process.exit(failures === 0 ? 0 : 1);
