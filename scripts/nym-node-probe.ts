/**
 * Does the Nym tunnel work from plain Node, and can a transaction be broadcast through it?
 * Uses the SDK's own fail-closed transport. Each attempt is its own process, so its own gateway.
 * Costs nothing: the broadcast is signed by a new, unfunded key, and the node's refusal is the
 * proof that eth_sendRawTransaction arrived. No address is printed.
 *
 *   npx tsx scripts/nym-node-probe.ts [attempts]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createPrivacyTransport } from '../packages/nym-transport/src/index.ts';

const RPC = 'https://bsc-testnet-rpc.publicnode.com';
const ECHO = 'https://api.ipify.org';

async function attempt() {
  const out: Record<string, unknown> = {};
  const started = Date.now();
  const transport = createPrivacyTransport({ allowedOrigins: [RPC, ECHO], connectTimeoutMs: 40_000, requestTimeoutMs: 30_000 });
  const timed = async <T>(name: string, work: () => Promise<T>) => {
    const at = Date.now();
    const result = await work();
    out[`${name}Ms`] = Date.now() - at;
    return result;
  };
  const rpc = async (method: string, params: unknown[]) => {
    const response = await transport.privacyFetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return (await response.json()) as { result?: string; error?: { message: string } };
  };
  try {
    await timed('connect', () => transport.connect());
    out.chainId = Number((await timed('chainId', () => rpc('eth_chainId', []))).result);
    const account = privateKeyToAccount(generatePrivateKey());
    const raw = await account.signTransaction({ chainId: 97, type: 'legacy', to: account.address, value: 0n, gas: 21_000n, gasPrice: 100_000_000n, nonce: 0 });
    const reply = await timed('broadcast', () => rpc('eth_sendRawTransaction', [raw]));
    out.broadcastReachedNode = /insufficient funds/i.test(reply.error?.message ?? '');
    out.broadcastReply = (reply.error?.message ?? reply.result ?? '').slice(0, 80);
    const direct = ((await (await fetch(`${ECHO}?format=json`)).json()) as { ip: string }).ip;
    const mixed = ((await (await timed('echo', () => transport.privacyFetch(`${ECHO}/?format=json`))).json()) as { ip: string }).ip;
    out.addressHidden = direct !== mixed;
    out.ok = out.chainId === 97 && out.broadcastReachedNode === true && out.addressHidden === true;
  } catch (error) {
    out.ok = false;
    out.error = `${(error as { code?: string }).code ?? ''} ${String((error as Error).cause ? ((error as Error).cause as Error).message : (error as Error).message)}`.slice(0, 200);
  }
  out.totalMs = Date.now() - started;
  console.log(`RESULT ${JSON.stringify(out)}`);
  process.exit(0);
}

async function main() {
  if (process.argv[2] === 'one') return attempt();
  const attempts = Number(process.argv[2] ?? 8);
  const results: Array<Record<string, unknown>> = [];
  for (let i = 0; i < attempts; i++) {
    let text = '';
    try {
      text = execFileSync(process.execPath, [...process.execArgv, process.argv[1]!, 'one'], { encoding: 'utf8', timeout: 150_000, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (error) {
      text = String((error as { stdout?: string }).stdout ?? '');
    }
    const line = text.split('\n').find((l) => l.startsWith('RESULT '));
    results.push(line ? (JSON.parse(line.slice(7)) as Record<string, unknown>) : { ok: false, error: 'no result' });
    console.log(JSON.stringify(results.at(-1)));
  }
  const report = {
    kind: 'saesame.nym-node',
    node: process.version,
    at: new Date().toISOString(),
    commit: process.env.GITHUB_SHA ?? null,
    runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
    attempts,
    succeeded: results.filter((r) => r.ok).length,
    results
  };
  mkdirSync('evidence/public', { recursive: true });
  writeFileSync('evidence/public/nym-node.json', `${JSON.stringify(report, null, 2)}\n`);
  console.log(`::notice title=nym-node::${report.succeeded}/${attempts} attempts succeeded`);
}
void main();
