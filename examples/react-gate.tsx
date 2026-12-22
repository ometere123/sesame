'use client';
/**
 * React, including Next.js client components: connect, prove and read behind one hook.
 *
 * The SDK is imported inside the event handler, so nothing that opens the mixnet or builds a proof
 * is evaluated during server rendering, and nothing protected is ever fetched by your server.
 */
import type { ResourceView, SaesameClient } from '@saesame/sdk';
import { useRef, useState } from 'react';

const API = 'https://saesame-api.delealufejoel.workers.dev';
const RPC = 'https://bsc-testnet-rpc.publicnode.com';

type State =
  | { step: 'idle' | 'connecting' | 'proving' | 'reading' }
  | { step: 'open'; document: ResourceView }
  | { step: 'refused'; code: string; message: string };

async function createClient(): Promise<SaesameClient> {
  const sdk = await import('@saesame/sdk');
  // A same-origin download of a public file. It carries nothing about the visitor.
  const ownFile = async (path: string) => new Uint8Array(await (await fetch(path)).arrayBuffer());
  return sdk.createSaesameClient({
    transport: sdk.createPrivacyTransport({ allowedOrigins: [API, RPC], probeUrl: `${API}/v1/health` }),
    apiUrl: API,
    rpcUrl: RPC,
    contracts: {
      registry: '0x74055543c6feb299eec7a2c9e730eddf72d7eba8',
      actionGate: '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1'
    },
    audience: location.origin,
    trustedIssuers: ['0xC27F0982e0F170412BCE0884D08012bf6b5a05F0'],
    loadArtifacts: async () => ({ wasm: await ownFile('/artifacts/semaphore-10.wasm'), zkey: await ownFile('/artifacts/semaphore-10.zkey') })
  });
}

export function useProtectedDocument(gateId: `0x${string}`) {
  const client = useRef<Promise<SaesameClient> | null>(null);
  const [state, setState] = useState<State>({ step: 'idle' });

  async function open(secret: Uint8Array) {
    try {
      setState({ step: 'connecting' });
      client.current ??= createClient();
      const saesame = await client.current;
      await saesame.connect();
      setState({ step: 'proving' });
      const access = await saesame.proveAccess({ gateId, secret });
      setState({ step: 'reading' });
      const first = access.resources[0];
      if (!first) throw new Error('This gate has no documents.');
      setState({ step: 'open', document: await saesame.fetchResource(access, first.id) });
    } catch (error) {
      // Every failure means nothing was granted.
      const { code = 'INTERNAL', message } = error as { code?: string; message: string };
      setState({ step: 'refused', code, message });
    }
  }

  return { state, open };
}

export function ProtectedDocument({ gateId, secret }: { gateId: `0x${string}`; secret: Uint8Array }) {
  const { state, open } = useProtectedDocument(gateId);
  const busy = state.step === 'connecting' || state.step === 'proving' || state.step === 'reading';
  return (
    <section aria-live="polite">
      <button type="button" disabled={busy} onClick={() => void open(secret)}>
        {busy ? `${state.step}…` : 'Open members’ document'}
      </button>
      {state.step === 'refused' && <p>{state.code}: {state.message}</p>}
      {/* Plain text from an issuer. Render it as text, never as markup. */}
      {state.step === 'open' && <pre>{state.document.body}</pre>}
    </section>
  );
}
