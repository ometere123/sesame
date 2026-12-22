/** One strict Nym transport and one SDK client for the whole application. */
import { createPrivacyTransport, createSaesameClient } from '@saesame/sdk';
import { ACTION_GATE, API, REGISTRY, RPC, SITE, TRUSTED_ISSUER } from './config.js';
import { store } from './store.js';

/** A public file from this application's own origin. It says nothing about the visitor. */
async function ownFile(name: string): Promise<Uint8Array> {
  // eslint-disable-next-line no-restricted-globals -- public circuit files from this origin, not a protected flow
  const response = await fetch(`/artifacts/${name}`);
  return new Uint8Array(await response.arrayBuffer());
}

export function note(line: string): void {
  store.log = [...store.log.slice(-119), line];
  store.changed();
}

// The SDK, the practice sessions and this application's own server all go through this.
export const transport = createPrivacyTransport({ allowedOrigins: [API, RPC, SITE], probeUrl: `${API}/v1/health` });

export const client = createSaesameClient({
  transport,
  apiUrl: API,
  rpcUrl: RPC,
  contracts: { registry: REGISTRY, actionGate: ACTION_GATE },
  audience: location.origin,
  trustedIssuers: [TRUSTED_ISSUER],
  loadArtifacts: async () => ({ wasm: await ownFile('semaphore-10.wasm'), zkey: await ownFile('semaphore-10.zkey') }),
  onStep: (step) => {
    if (step.phase !== 'start') note(`${step.flow} ${step.label} · ${step.phase === 'done' ? `${((step.ms ?? 0) / 1000).toFixed(2)}s` : step.code}`);
  }
});
