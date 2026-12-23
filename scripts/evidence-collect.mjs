// pnpm evidence:collect: gathers the recorded runs, reads every transaction they mention back from
// BNB testnet, and writes chain.json, a SHA-256 manifest, the downloadable copies and the summary
// the evidence page renders. It measures nothing itself and invents nothing: a run that is not on
// disk is listed as not recorded.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { evaluate } from './acceptance.mjs';
import { measured } from './measured.mjs';
import { codeHash, DIR, PUBLIC_COPY, rawIpAddresses, receipt, rpc, sha256 } from './evidence-lib.mjs';

const read = (name) => (existsSync(`${DIR}/${name}`) ? JSON.parse(readFileSync(`${DIR}/${name}`, 'utf8')) : null);
const deployment = JSON.parse(readFileSync('deployments/bsc-testnet.json', 'utf8'));

// Transactions, with what each one was.
const seen = new Map();
const add = (hash, purpose, source) => hash && !seen.has(hash) && seen.set(hash, { hash, purpose, source });
for (const t of deployment.transactions) add(t.hash, t.purpose, 'deployments/bsc-testnet.json');
const demo = read('e2e-demo.json');
const names = { create_gate: 'create a gate with its first root', register_action: 'register a one-use action', redeem: 'redeem a one-use ticket', advance_root: 'publish a new root (revocation)' };
for (const t of demo?.session?.transactions ?? []) add(t.txHash, names[t.kind] ?? t.kind, 'e2e-demo.json');
for (const t of read('e2e-mobile.json')?.session?.transactions ?? []) add(t.txHash, names[t.kind] ?? t.kind, 'e2e-mobile.json');
const normal = read('normal-connection.json');
for (const t of normal?.transactions ?? []) add(t.txHash, names[t.kind] ?? t.kind, 'normal-connection.json');
const live = read('e2e-live.json');
for (const step of live?.steps ?? []) add(step.detail?.match(/0x[0-9a-f]{64}/)?.[0], 'redeem a one-use ticket', 'e2e-live.json');
add(read('e2e-consumer.json')?.ticketTx?.match(/0x[0-9a-f]{64}/)?.[0], 'redeem a one-use ticket (Field Library)', 'e2e-consumer.json');

const transactions = [];
for (const entry of seen.values()) transactions.push({ ...entry, receipt: await receipt(entry.hash) });
const contracts = [];
for (const [name, c] of Object.entries(deployment.contracts)) {
  const verified = await fetch(`https://sourcify.dev/server/v2/contract/97/${c.address}`).then((r) => r.json()).then((r) => r.match ?? null, () => null);
  contracts.push({ name, address: c.address, sourcify: verified, recordedCodeHash: c.codeHash, onChainCodeHash: await codeHash(c.address), deployTx: c.txHash, block: Number(c.block) });
}
// What the relayer has paid for everything it ever sent: what it was given, less what it has.
const relayerAddress = '0x88e51B869c8cC219408cdC0E92C92178C0d94223';
const funded = (await Promise.all(deployment.transactions.filter((t) => t.purpose === `fund ${relayerAddress}`).map((t) => rpc.getTransaction({ hash: t.hash })))).reduce((sum, t) => sum + t.value, 0n);
const [balance, sent] = await Promise.all([rpc.getBalance({ address: relayerAddress }), rpc.getTransactionCount({ address: relayerAddress })]);
const relayer = { address: relayerAddress, transactions: sent, fundedWei: funded.toString(), balanceWei: balance.toString(), spentWei: (funded - balance).toString() };
writeFileSync(`${DIR}/chain.json`, `${JSON.stringify({ kind: 'saesame.chain', readAt: new Date().toISOString(), chainId: 97, contracts, transactions, relayer }, null, 1)}\n`);

// Manifest over every public artifact.
const files = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'manifest.json').sort();
const manifest = {
  kind: 'saesame.evidence.manifest',
  generatedAt: new Date().toISOString(),
  commit: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(),
  files: files.map((name) => {
    const bytes = readFileSync(`${DIR}/${name}`);
    const leaks = rawIpAddresses(bytes.toString());
    if (leaks.length) throw new Error(`${name} holds an unmasked address; refusing to publish it`);
    const body = JSON.parse(bytes.toString());
    return { name, bytes: bytes.length, sha256: sha256(bytes), kind: body.kind ?? null, status: body.status ?? null, commit: body.commit ?? null, runUrl: body.runUrl ?? null, recordedAt: body.finishedAt ?? body.generatedAt ?? body.startedAt ?? body.readAt ?? null };
  })
};
writeFileSync(`${DIR}/manifest.json`, `${JSON.stringify(manifest, null, 1)}\n`);

rmSync(PUBLIC_COPY, { recursive: true, force: true });
mkdirSync(PUBLIC_COPY, { recursive: true });
for (const name of [...files, 'manifest.json']) copyFileSync(`${DIR}/${name}`, `${PUBLIC_COPY}/${name}`);

// What the page shows.
const bench = read('routing-benchmark.json');
const bypass = read('bypass.json');
const tests = read('tests.json');
const sdk = read('external-sdk-registry.json') ?? read('external-sdk.json');
const consumer = read('e2e-consumer.json');
const reviewer = read('e2e-reviewer.json');
const bnbLive = read('bnb-live.json');
const mobile = read('e2e-mobile.json');
const nym = read('preflight-nym.json');
// Gas from the receipts, waiting times from the two complete demo runs in a browser over Nym.
const runs = [demo, mobile].filter((r) => r?.session?.steps);
const cost = (purpose, step) => {
  const found = transactions.filter((t) => t.purpose.startsWith(purpose) && t.receipt?.status === 'success');
  return { transactions: found.length, gasUsed: [Math.min(...found.map((t) => t.receipt.gasUsed)), Math.max(...found.map((t) => t.receipt.gasUsed))], feeWei: Math.max(...found.map((t) => Number(t.receipt.feeWei))).toString(), waitedMs: step ? runs.map((r) => r.session.steps.find((s) => s.step === step)?.ms).filter(Boolean) : [] };
};
const costs = {
  runs: runs.map((r) => ({ recordedAt: r.finishedAt, runUrl: r.runUrl })),
  rows: { create: cost(names.create_gate, null), action: cost(names.register_action, 'session'), claim: cost(names.redeem, 'redeem'), removal: cost(names.advance_root, 'revoke') },
  relayer
};
const cold = read('cold-starts.json');
const summary = {
  costs,
  coldStarts: cold && { startedAt: cold.startedAt, finishedAt: cold.finishedAt, runUrl: cold.runUrl, machines: cold.machines, browser: cold.browser, settings: cold.settings, method: cold.method, ...cold.summary },
  normalConnection: normal,
  generatedAt: manifest.generatedAt,
  manifest: manifest.files,
  contracts,
  transactions,
  benchmark: bench && { status: bench.status, recordedAt: bench.finishedAt, runUrl: bench.runUrl, commit: bench.commit, trials: bench.trials, method: bench.method, browser: bench.browser, coldTunnelSetupMs: bench.coldTunnelSetupMs ?? null, sourceIp: bench.sourceIp ?? null, localProofMs: bench.localProofMs ?? null, failures: bench.failures?.length ?? null, rows: bench.summary ?? [] },
  bypass: bypass && { status: bypass.status, recordedAt: bypass.finishedAt, commit: bypass.commit, apps: bypass.apps, transportTests: { passed: bypass.transportTests.passed, failed: bypass.transportTests.failed }, sourceScan: { files: bypass.sourceScan.files, unexplained: bypass.sourceScan.unexplained.length }, residual: bypass.residual },
  journeys: [live, demo?.session && demo, mobile?.session && mobile, consumer, reviewer].filter(Boolean).map((r) => ({ kind: r.kind, status: r.status, recordedAt: r.finishedAt, runUrl: r.runUrl, base: r.base, commit: r.commit, directResponses: r.wire.responsesFromProtectedOrigins, steps: r.session?.steps ? r.session.steps.map((s) => ({ name: s.title, ok: s.ok, ms: s.ms, code: s.code ?? null })) : r.steps.map((s) => ({ name: s.name, ok: s.ok, ms: s.ms, code: null })) })),
  tests: tests && { status: tests.status, commit: tests.commit, recordedAt: tests.generatedAt, suites: tests.suites.map(({ name, command, passed, failed, skipped }) => ({ name, command, passed, failed, skipped })) },
  sdk: sdk && { status: sdk.status ?? null, recordedAt: sdk.finishedAt ?? sdk.startedAt ?? null },
  nymPreflight: nym && { status: nym.status, runner: nym.runner },
  comparison: read('comparison.json'),
  bnbLive: bnbLive && { observedAt: bnbLive.observedAt, method: bnbLive.method, passed: bnbLive.passed, failed: bnbLive.failed, checks: bnbLive.checks.map(({ name, ok }) => ({ name, ok })) },
  cpu: read('worker-cpu.json'),
  load: read('load.json') && { status: read('load.json').status, recordedAt: read('load.json').finishedAt, commit: read('load.json').commit, visitors: read('load.json').summary[0]?.of ?? 0, wallClockMs: read('load.json').wallClockMs, summary: read('load.json').summary },
  observedFailure: read('nym-failure-observed.json') && { runUrl: read('nym-failure-observed.json').runUrl, observation: read('nym-failure-observed.json').observation }
};
summary.acceptance = evaluate({ tests, journeys: summary.journeys, bypass, benchmark: bench, external: sdk });
// The same matrix as a document, so it cannot drift from the recorded runs.
const OUTSIDE = {
  'CR-10': 'Not applicable (no holder wallet)',
  'CR-25': 'Checked by `pnpm evidence:verify`',
  'CR-26': 'Met by disclosure'
};
const verdict = (row) => (row.state === 'shown' ? 'Verified' : row.state === 'not-shown' ? '**Not shown**' : OUTSIDE[row.id]);
writeFileSync(
  'docs/ACCEPTANCE.md',
  `# Acceptance reconciliation

Generated by \`pnpm evidence:collect\` on ${manifest.generatedAt} from the recorded runs; do not edit by hand. Criteria are those of \`docs/PRD.md\` section 14.

"Verified" means every check named in the row passed in an automated run recorded under \`evidence/public/\`. It is this project's own testing, not an independent audit.

| ID | Requirement | Verdict | Checks | Note |
| --- | --- | --- | --- | --- |
${summary.acceptance.map((r) => `| ${r.id} | ${r.requirement} | ${verdict(r)} | ${r.checks.map((c) => `${c.ok ? '' : 'FAILED '}${c.label}`).join('; ') || '—'} | ${r.note ?? ''} |`).join('\n')}
`
);
mkdirSync('apps/web/content', { recursive: true });
writeFileSync('apps/web/content/evidence.json', `${JSON.stringify(summary, null, 1)}\n`);
writeFileSync('apps/web/src/lib/measured.json', `${JSON.stringify(measured(DIR), null, 1)}\n`);
for (const row of summary.acceptance.filter((r) => r.state === 'not-shown')) console.log(`not shown: ${row.id} ${row.checks.filter((c) => !c.ok).map((c) => c.label).join('; ')}`);
console.log(`${files.length} artifacts, ${transactions.filter((t) => t.receipt).length}/${transactions.length} transactions read back from chain`);
