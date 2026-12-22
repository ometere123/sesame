import './style.css';
import { createPrivacyTransport, createSaesameClient, openCredential, SaesameError, TransportError, type Access } from '@saesame/sdk';

// Public values of the BNB testnet deployment. A host pins these itself.
const API = 'https://saesame-api.delealufejoel.workers.dev';
const RPC = 'https://bsc-testnet-rpc.publicnode.com';
const DEMO_GATE = '0x42fa56057ff37324220663b989a683ac67d5a6ecaf2e507a2047285b436ae634';
const DEMO_MEMBER = 'da131f315b3bf71afebcbe6b23e6bfd35235dbc49ed2471f4ddb41c6393da3c6';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const say = (id: string, text: string, tone: 'ok' | 'bad' | '' = '') => {
  const node = $(id);
  node.textContent = text;
  node.dataset.tone = tone;
};

/** A public file from this application's own origin. It says nothing about the visitor. */
async function ownFile(name: string): Promise<Uint8Array> {
  // eslint-disable-next-line no-restricted-globals -- same-origin static circuit file, not a protected flow
  const response = await fetch(`/artifacts/${name}`);
  return new Uint8Array(await response.arrayBuffer());
}

const client = createSaesameClient({
  transport: createPrivacyTransport({ allowedOrigins: [API, RPC], probeUrl: `${API}/v1/health` }),
  apiUrl: API,
  rpcUrl: RPC,
  contracts: { registry: '0x74055543c6feb299eec7a2c9e730eddf72d7eba8', actionGate: '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1' },
  audience: location.origin,
  trustedIssuers: ['0xC27F0982e0F170412BCE0884D08012bf6b5a05F0'],
  loadArtifacts: async () => ({ wasm: await ownFile('semaphore-10.wasm'), zkey: await ownFile('semaphore-10.zkey') }),
  onStep: (step) => {
    if (step.phase === 'start') return;
    const item = document.createElement('li');
    item.textContent = `${step.flow} ${step.label} · ${step.phase === 'done' ? `${((step.ms ?? 0) / 1000).toFixed(2)}s` : step.code}`;
    $('steps').append(item);
  }
});

let secret: Uint8Array | null = null;
let access: Access | null = null;

const describe = (error: unknown) => {
  if (!(error instanceof SaesameError || error instanceof TransportError)) return 'Something failed. Nothing was granted.';
  const next = error.code === 'TUNNEL_UNAVAILABLE' && !error.message.includes('Reload') ? ' Reload the page to connect through another gateway.' : '';
  return `${error.code}: ${error.message}${next}`;
};

function refresh() {
  $<HTMLButtonElement>('open').disabled = (client.status !== 'ready' && client.status !== 'degraded') || !secret;
  $<HTMLButtonElement>('disconnect').disabled = !access || (client.status !== 'ready' && client.status !== 'degraded');
}

async function run(button: string, output: string, work: () => Promise<void>) {
  const control = $<HTMLButtonElement>(button);
  control.disabled = true;
  try {
    await work();
  } catch (error) {
    say(output, describe(error), 'bad');
  } finally {
    control.disabled = false;
    refresh();
  }
}

$<HTMLInputElement>('gate').value = DEMO_GATE;

$('connect').addEventListener('click', () =>
  void run('connect', 'tunnel', async () => {
    say('tunnel', 'Building the tunnel…');
    await client.connect();
    say('tunnel', 'Nym tunnel ready', 'ok');
  })
);

$('demo').addEventListener('click', () => {
  secret = Uint8Array.from(DEMO_MEMBER.match(/../g)!, (b) => parseInt(b, 16));
  say('credential', 'Demo member loaded (fictional, public)', 'ok');
  refresh();
});

$('restore').addEventListener('click', () =>
  void run('restore', 'credential', async () => {
    const file = $<HTMLInputElement>('file').files?.[0];
    if (!file) return say('credential', 'Choose a backup file first.', 'bad');
    secret = await openCredential(await file.text(), $<HTMLInputElement>('passphrase').value);
    $<HTMLInputElement>('passphrase').value = '';
    say('credential', 'Your credential is unlocked in this tab', 'ok');
  })
);

async function read() {
  const resource = access!.resources[0];
  if (!resource) return say('status', 'This gate has nothing for this application.', 'bad');
  const page = await client.fetchResource(access!, resource.id);
  $('title').textContent = page.title;
  $('body').textContent = page.body;
  $('content').hidden = false;
}

$('open').addEventListener('click', () =>
  void run('open', 'status', async () => {
    $('content').hidden = true;
    say('status', 'Reading the group and proving on this device…');
    access = await client.proveAccess({ gateId: $<HTMLInputElement>('gate').value.trim() as `0x${string}`, secret: secret! });
    await read();
    say('status', 'Access granted for five minutes', 'ok');
  })
);

$('direct').addEventListener('click', () =>
  void run('direct', 'check', async () => {
    try {
      // eslint-disable-next-line no-restricted-globals -- deliberate: the security policy must refuse this
      await fetch(`${API}/v1/health`, { mode: 'no-cors' });
      say('check', 'A direct request was allowed. This would be a defect.', 'bad');
    } catch {
      say('check', 'Direct request refused by the browser before anything left.', 'ok');
    }
  })
);

$('disconnect').addEventListener('click', () =>
  void run('disconnect', 'check', async () => {
    await client.disconnect();
    say('tunnel', 'Disconnected. Reload to connect again.');
    $('content').hidden = true;
    try {
      await read();
      say('check', 'Content was served without a tunnel. This would be a defect.', 'bad');
    } catch (error) {
      say('check', `Refused without a tunnel. ${describe(error)}`, 'ok');
    }
  })
);
