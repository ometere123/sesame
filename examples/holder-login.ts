/**
 * Browser: connect to Nym, prove membership, read protected content.
 * Every request below goes through the mixnet. If the tunnel is not ready, the call throws.
 */
import { createPrivacyTransport, createSaesameClient, openCredential } from '@saesame/sdk';

const API = 'https://saesame-api.delealufejoel.workers.dev';
const RPC = 'https://bsc-testnet-rpc.publicnode.com';

export async function signIn(gateId: `0x${string}`, backupFile: string, passphrase: string) {
  const transport = createPrivacyTransport({ allowedOrigins: [API, RPC], probeUrl: `${API}/v1/health` });
  const client = createSaesameClient({
    transport,
    apiUrl: API,
    rpcUrl: RPC,
    contracts: {
      registry: '0x74055543c6feb299eec7a2c9e730eddf72d7eba8',
      actionGate: '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1'
    },
    audience: location.origin,
    trustedIssuers: ['0xC27F0982e0F170412BCE0884D08012bf6b5a05F0'],
    // The circuit files are served by your own site. Their hashes are checked before use.
    loadArtifacts: async () => ({
      wasm: await staticFile('/artifacts/semaphore-10.wasm'),
      zkey: await staticFile('/artifacts/semaphore-10.zkey')
    }),
    onStep: (step) => console.debug(step.flow, step.label, step.phase)
  });

  await client.connect();
  const secret = await openCredential(backupFile, passphrase);
  const access = await client.proveAccess({ gateId, secret });
  const first = access.resources[0];
  return first ? client.fetchResource(access, first.id) : null;
}

/** A plain same-origin download of a public file. It carries nothing about the holder. */
async function staticFile(path: string): Promise<Uint8Array> {
  const response = await fetch(path);
  return new Uint8Array(await response.arrayBuffer());
}
