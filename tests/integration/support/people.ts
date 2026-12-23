// Members and organisers for tests, each with the real SDK. The Nym driver is replaced by one that
// hands requests to the local Worker and chain, so this says nothing about routing.
import { readFileSync } from 'node:fs';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { commitmentOf, createIssuerClient, createPrivacyTransport, createSaesameClient, newHolderSecret, type MixDriver } from '../../../packages/sdk/src/index.ts';
import { ARTIFACTS } from './chain.ts';
import { API, APP, type Stack } from './stack.ts';

const RPC = 'https://rpc.saesame.test';
const artifacts = { wasm: new Uint8Array(readFileSync(ARTIFACTS.wasm)), zkey: new Uint8Array(readFileSync(ARTIFACTS.zkey)) };

export function people(stack: Stack) {
  const driver: MixDriver = {
    setup: async () => {},
    fetch: async (url, init) => {
      const target = new URL(url);
      if (target.origin === API) return (await stack.mf.dispatchFetch(url, init as never)) as unknown as Response;
      return fetch(stack.chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: init.body as string });
    },
    state: async () => 'ready',
    disconnect: async () => {}
  };
  const connected = async () => {
    const transport = createPrivacyTransport({ allowedOrigins: [API, RPC], probeUrl: `${API}/v1/health`, driver });
    await transport.connect();
    return transport;
  };
  return {
    /** The console, signed in with this key. */
    organiser: async (key = stack.adminToken) => createIssuerClient({ transport: await connected(), apiUrl: API, adminToken: key }),
    member: async (audience = APP) =>
      createSaesameClient({
        transport: await connected(),
        apiUrl: API,
        rpcUrl: RPC,
        contracts: { registry: stack.chain.registry, actionGate: stack.chain.actionGate },
        audience,
        trustedIssuers: [privateKeyToAccount(stack.issuerKey).address],
        loadArtifacts: async () => artifacts
      })
  };
}

export const card = () => {
  const secret = newHolderSecret();
  return { secret, commitment: commitmentOf(secret).toString() };
};

export const group = (name: string, more: Record<string, unknown> = {}) => ({
  name,
  title: `Group ${name}`,
  audiences: [APP],
  issuerStatement: 'Synthetic test. All members are fictional.',
  resources: [{ id: 'note', title: 'Note', audiences: [APP], body: 'Only members read this.' }],
  actions: [{ name: `${name}-seat`, title: 'Seat', deadline: Math.floor(Date.now() / 1000) + 86_400, capacity: 5 }],
  members: [] as string[],
  ...more
});

export const code = async (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'ok',
    (error: { code?: string; message?: string }) => error.code ?? String(error.message)
  );

export type GroupId = Hex;
