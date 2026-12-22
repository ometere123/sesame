/**
 * The same job done three ways: a member logs in twice and reads one protected page.
 *
 *   wallet gate   sign-in with a wallet signature, checked against an address allowlist
 *   status list   present a signed credential; the verifier checks a cached revocation bitstring
 *   Saesame       the published SDK against the real Worker and contracts on a local chain
 *
 * The two baselines are minimal in-process implementations written for this comparison, not
 * third-party products. Everything runs locally, so times are compute only and no address is
 * measured here; network figures come from the routing benchmark.
 *
 * A value "links" a member if it is sent in both of their logins and in none of another member's.
 *
 *   pnpm compare
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { decodeJwt, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import { verifyMessage, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createSiweMessage, parseSiweMessage } from 'viem/siwe';
import {
  commitmentOf, createIssuerClient, createPrivacyTransport, createSaesameClient, newHolderSecret, type MixDriver
} from '../../packages/sdk/src/index.ts';
import { ARTIFACTS } from '../integration/support/chain.ts';
import { API, APP, startStack } from '../integration/support/stack.ts';

const RUNS = 5;

interface Sent {
  host: string;
  /** field name to value, for everything that left the holder's device */
  values: Array<[string, string]>;
}

function leaves(value: unknown, name: string, out: Array<[string, string]>): void {
  if (Array.isArray(value)) value.forEach((v) => leaves(v, name, out));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => leaves(v, k, out));
  else if (value !== null && value !== undefined) out.push([name, String(value)]);
}

function record(log: Sent[], url: string, headers: Record<string, string> = {}, body?: unknown): void {
  const target = new URL(url);
  const values: Array<[string, string]> = [];
  target.pathname.split('/').filter(Boolean).forEach((part) => values.push(['path', part]));
  target.searchParams.forEach((v, k) => values.push([k, v]));
  const token = headers.authorization?.replace(/^Bearer /, '');
  if (token) {
    values.push(['authorization', token]);
    if (token.split('.').length === 3) leaves(decodeJwt(token), 'claim', values);
  }
  if (body !== undefined) {
    // JSON-RPC envelope counters are not holder data.
    const rest = { ...(body as Record<string, unknown>) };
    if (rest.jsonrpc !== undefined) {
      delete rest.jsonrpc;
      delete rest.id;
    }
    leaves(rest, 'body', values);
  }
  log.push({ host: target.host, values });
}

function linking(first: Sent[], second: Sent[], other: Sent[]): string[] {
  const set = (log: Sent[]) => new Set(log.flatMap((s) => s.values.map(([, v]) => v)));
  const inSecond = set(second);
  const inOther = set(other);
  const names = first.flatMap((s) => s.values).filter(([, v]) => inSecond.has(v) && !inOther.has(v)).map(([name]) => name);
  return [...new Set(names)].sort();
}

const median = (values: number[]) => Math.round([...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!);

async function measure(login: (member: number, log: Sent[]) => Promise<void>) {
  const logs: Sent[][] = [[], [], []];
  await login(0, logs[0]!);
  await login(1, logs[1]!);
  await login(0, logs[2]!);
  const times: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now();
    await login(0, []);
    times.push(performance.now() - started);
  }
  return {
    hostsContactedByHolder: [...new Set(logs[0]!.map((s) => s.host))],
    requestsPerLogin: logs[0]!.length,
    valuesLinkingTwoLogins: linking(logs[0]!, logs[2]!, logs[1]!),
    loginComputeMsMedian: median(times)
  };
}

// ---- Baseline 1: wallet gate -------------------------------------------------------------------

async function walletGate() {
  const started = performance.now();
  const wallets = [privateKeyToAccount(generatePrivateKey()), privateKeyToAccount(generatePrivateKey())];
  const allowlist = new Set(wallets.map((w) => w.address));
  const setupMs = Math.round(performance.now() - started);
  const sessions = new Set<string>();
  const host = 'https://wallet-gate.example';

  const login = async (member: number, log: Sent[]) => {
    const wallet = wallets[member]!;
    const nonce = randomBytes(12).toString('hex');
    record(log, `${host}/nonce`, {}, { address: wallet.address });
    const message = createSiweMessage({ address: wallet.address, chainId: 97, domain: 'wallet-gate.example', nonce, uri: host, version: '1' });
    const signature = await wallet.signMessage({ message });
    record(log, `${host}/verify`, {}, { message, signature, address: wallet.address });
    const claimed = parseSiweMessage(message);
    if (claimed.nonce !== nonce || !allowlist.has(claimed.address!) || !(await verifyMessage({ address: claimed.address!, message, signature }))) throw new Error('refused');
    const session = randomUUID();
    sessions.add(session);
    record(log, `${host}/content`, { authorization: `Bearer ${session}` });
    if (!sessions.has(session)) throw new Error('refused');
  };
  return { setupMs, ...(await measure(login)) };
}

// ---- Baseline 2: signed credential with a cached status list -------------------------------------

async function statusList() {
  const started = performance.now();
  const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  const list = gzipSync(Buffer.alloc(16_384)).toString('base64url'); // 131,072 entries, none revoked
  const published = await new SignJWT({ encodedList: list }).setProtectedHeader({ alg: 'EdDSA' }).sign(privateKey);
  const credentials = await Promise.all(
    [7, 8].map((statusListIndex) =>
      new SignJWT({ statusListIndex, statusListCredential: 'https://issuer.example/status/1' })
        .setProtectedHeader({ alg: 'EdDSA' })
        .setSubject(`urn:uuid:${randomUUID()}`)
        .sign(privateKey)
    )
  );
  const setupMs = Math.round(performance.now() - started);
  // The verifier fetched the list once and keeps it; holders do not contact the issuer at login.
  const cached = gunzipSync(Buffer.from((await jwtVerify(published, publicKey)).payload.encodedList as string, 'base64url'));
  const sessions = new Set<string>();
  const host = 'https://status-list-gate.example';

  const login = async (member: number, log: Sent[]) => {
    const credential = credentials[member]!;
    record(log, `${host}/verify`, {}, { credential, ...decodeJwt(credential) });
    const { payload } = await jwtVerify(credential, publicKey);
    const index = payload.statusListIndex as number;
    if (cached[index >> 3]! & (0x80 >> (index & 7))) throw new Error('revoked');
    const session = randomUUID();
    sessions.add(session);
    record(log, `${host}/content`, { authorization: `Bearer ${session}` });
  };
  return { setupMs, ...(await measure(login)) };
}

// ---- Saesame -------------------------------------------------------------------------------------

async function saesame() {
  const RPC = 'https://rpc.saesame.test';
  const platformFetch = globalThis.fetch;
  const stack = await startStack(8955);
  try {
    let log: Sent[] = [];
    const driver: MixDriver = {
      async setup() {},
      async state() {
        return 'ready';
      },
      async disconnect() {},
      async fetch(url, init) {
        const headers = Object.fromEntries(new Headers((init as RequestInit | undefined)?.headers).entries());
        const raw = (init as RequestInit | undefined)?.body;
        record(log, url, headers, typeof raw === 'string' ? JSON.parse(raw) : undefined);
        if (new URL(url).origin === API) return (await stack.mf.dispatchFetch(url, init as never)) as unknown as Response;
        return platformFetch(stack.chain.url, init);
      }
    };
    const transport = () => createPrivacyTransport({ allowedOrigins: [API, RPC], driver });
    const members = [newHolderSecret(), newHolderSecret(), ...Array.from({ length: 18 }, () => newHolderSecret())];

    const issuerTransport = transport();
    await issuerTransport.connect();
    const started = performance.now();
    const gate = await createIssuerClient({ transport: issuerTransport, apiUrl: API, adminToken: stack.adminToken }).createGate({
      name: 'comparison',
      title: 'Comparison',
      audiences: [APP],
      issuerStatement: 'Synthetic test. All members are fictional.',
      resources: [{ id: 'page', title: 'Page', audiences: [APP], body: 'Members only.' }],
      actions: [],
      members: members.map((s) => commitmentOf(s).toString())
    });
    await stack.drain();
    const setupMs = Math.round(performance.now() - started);

    const artifacts = { wasm: new Uint8Array(readFileSync(ARTIFACTS.wasm)), zkey: new Uint8Array(readFileSync(ARTIFACTS.zkey)) };
    const login = async (member: number, into: Sent[]) => {
      const client = createSaesameClient({
        transport: transport(),
        apiUrl: API,
        rpcUrl: RPC,
        contracts: { registry: stack.chain.registry, actionGate: stack.chain.actionGate },
        audience: APP,
        trustedIssuers: [privateKeyToAccount(stack.issuerKey as Hex).address],
        loadArtifacts: async () => artifacts
      });
      await client.connect();
      log = into;
      const access = await client.proveAccess({ gateId: gate.gateId, secret: members[member]! });
      await client.fetchResource(access, 'page');
      log = [];
    };
    return { setupMs, ...(await measure(login)) };
  } finally {
    await stack.stop();
  }
}

const report = {
  kind: 'saesame.comparison',
  runner: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local',
  commit: process.env.GITHUB_SHA ?? execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(),
  at: new Date().toISOString(),
  note: 'In-process baselines on one machine: times are compute only, with no network. A value links a member if it is sent in both of their logins and in none of another member’s.',
  approaches: [
    {
      name: 'Wallet gate',
      ...(await walletGate()),
      sourceAddressSeenByVerifier: 'the holder’s own (direct)',
      holderSteps: ['have a wallet', 'connect it', 'sign the message'],
      revocation: 'remove the address from the allowlist'
    },
    {
      name: 'Signed credential and cached status list',
      ...(await statusList()),
      sourceAddressSeenByVerifier: 'the holder’s own (direct)',
      holderSteps: ['obtain a credential', 'present it'],
      revocation: 'set a bit; takes effect when verifiers refresh their copy'
    },
    {
      name: 'Saesame',
      ...(await saesame()),
      sourceAddressSeenByVerifier: 'a Nym exit (measured by the routing benchmark)',
      holderSteps: ['accept an invitation and protect the secret with a passphrase', 'connect to Nym', 'prove membership'],
      revocation: 'publish a new root; takes effect when the transaction is final'
    }
  ]
};
mkdirSync('evidence/public', { recursive: true });
writeFileSync('evidence/public/comparison.json', `${JSON.stringify(report, null, 1)}\n`);
for (const a of report.approaches) console.log(a.name, JSON.stringify({ links: a.valuesLinkingTwoLogins, requests: a.requestsPerLogin, hosts: a.hostsContactedByHolder.length, setupMs: a.setupMs, loginMs: a.loginComputeMsMedian }));
process.exit(0);
