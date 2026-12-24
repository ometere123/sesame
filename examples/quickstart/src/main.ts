import { createPrivacyTransport, createSaesameClient, openCredential } from '@saesame/sdk';
import { API, CONTRACTS, ISSUER, RPC } from './config';

/** Your own public files. This is the only plain request, and it says nothing about the member. */
const file = async (path: string) => new Uint8Array(await (await fetch(path)).arrayBuffer());

const client = createSaesameClient({
  transport: createPrivacyTransport({ allowedOrigins: [API, RPC], probeUrl: `${API}/v1/health` }),
  apiUrl: API,
  rpcUrl: RPC,
  contracts: CONTRACTS,
  audience: location.origin, // has to be allowed by the service and named by the group
  trustedIssuers: [ISSUER],
  loadArtifacts: async () => ({ wasm: await file('/artifacts/semaphore-10.wasm'), zkey: await file('/artifacts/semaphore-10.zkey') })
});
// Now rather than while proving, when the time of the download would say something.
client.prepare();

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const status = $<HTMLElement>('[role=status]');
const say = (text: string) => void (status.textContent = text);

const WHAT_HELPS: Record<string, string> = {
  REVOKED: 'This card is not in the group.',
  FORBIDDEN: 'This web site is not allowed for that group. Its organiser has to ask for it before making the group.',
  NOT_FOUND: 'There is no such group.',
  GATE_PAUSED: 'The group is paused.',
  STALE_ROOT: 'The member list has just changed. Try again.'
};

$<HTMLFormElement>('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.target as HTMLFormElement);
  const button = $<HTMLButtonElement>('button');
  button.disabled = true;
  try {
    const secret = await openCredential(await (form.get('card') as File).text(), String(form.get('passphrase')));
    if (client.status !== 'ready') {
      say('Connecting to Nym. This can take a while.');
      await client.connect();
    }
    say('Making the proof on this device.');
    const access = await client.proveAccess({ gateId: form.get('gate') as `0x${string}`, secret });
    const first = access.resources[0];
    say('You are in. Nobody learned which member you are.');
    if (first) {
      const page = await client.fetchResource(access, first.id);
      const [title, text] = [$('article h2'), $('article p')];
      title.textContent = first.title;
      text.textContent = page.body; // as text, never as HTML
      $<HTMLElement>('article').hidden = false;
    }
  } catch (error) {
    const { code } = error as { code?: string };
    // A tunnel is built once per page. Nothing is ever sent another way.
    const broken = client.status === 'failed' || client.status === 'closed';
    say(WHAT_HELPS[code ?? ''] ?? (broken ? 'Nym did not connect, and nothing was sent. Reload the page to try again.' : `That did not work (${code ?? 'unknown'}).`));
  } finally {
    button.disabled = false;
  }
});
