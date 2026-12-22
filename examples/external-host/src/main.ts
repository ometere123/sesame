import './style.css';
import {
  commitmentOf,
  createPrivacyTransport,
  createSaesameClient,
  newHolderSecret,
  openCredential,
  SaesameError,
  TransportError,
  type Access,
  type Claim
} from '@saesame/sdk';
import { ACTION_GATE, API, REGISTRY, RPC, SITE, TRUSTED_ISSUER } from './config.js';
import { practiceStatus, revokePractice, startPractice, type PracticeSession, type PracticeStage } from './practice.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => $<HTMLButtonElement>(id);
type Tone = 'ok' | 'bad' | 'wait' | '';
function say(id: string, text: string, tone: Tone = '') {
  const node = $(id);
  node.textContent = text;
  node.dataset.tone = tone;
}

function log(line: string) {
  const item = document.createElement('li');
  item.textContent = line;
  $('steps').append(item);
}

/** A public file from this application's own origin. It says nothing about the visitor. */
async function ownFile(name: string): Promise<Uint8Array> {
  // eslint-disable-next-line no-restricted-globals -- same-origin static circuit file, not a protected flow
  const response = await fetch(`/artifacts/${name}`);
  return new Uint8Array(await response.arrayBuffer());
}

// One strict transport for the SDK, the practice sessions and this application's own server.
const transport = createPrivacyTransport({ allowedOrigins: [API, RPC, SITE], probeUrl: `${API}/v1/health` });
const client = createSaesameClient({
  transport,
  apiUrl: API,
  rpcUrl: RPC,
  contracts: { registry: REGISTRY, actionGate: ACTION_GATE },
  audience: location.origin,
  trustedIssuers: [TRUSTED_ISSUER],
  loadArtifacts: async () => ({ wasm: await ownFile('semaphore-10.wasm'), zkey: await ownFile('semaphore-10.zkey') }),
  onStep: (step) => {
    if (step.phase !== 'start') log(`${step.flow} ${step.label} · ${step.phase === 'done' ? `${((step.ms ?? 0) / 1000).toFixed(2)}s` : step.code}`);
  }
});

interface Membership {
  secret: Uint8Array;
  gateId: `0x${string}`;
  /** Present only for a practice membership. */
  practice?: PracticeSession & { token: string };
  claim?: Claim;
  /** The practice gate is final on chain. */
  ready?: boolean;
  /** Withdrawal has been asked for; do not ask twice. */
  revoking?: boolean;
  revoked?: boolean;
}

const STORE = 'field-library.practice.v1';
/** The secret and token of a practice membership being created. */
const PENDING = `${STORE}.pending`;
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (value: string) => Uint8Array.from(value.match(/../g) ?? [], (b) => parseInt(b, 16));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const codeOf = (error: unknown) => (error as { code?: string }).code ?? 'INTERNAL';

let membership: Membership | null = null;
let access: Access | null = null;
/** The grant held at the moment of withdrawal, to show that it stops working. */
let withdrawn: Access | null = null;
let busy = false;

/** A practice membership survives a reload of this tab, which is how a tunnel is rebuilt. */
function remember() {
  if (!membership?.practice) return;
  window.sessionStorage.setItem(STORE, JSON.stringify({ ...membership, secret: hex(membership.secret) }));
}
function recall(): Membership | null {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(STORE) ?? 'null') as (Omit<Membership, 'secret'> & { secret: string }) | null;
    if (!saved?.practice || saved.practice.expiresAt * 1000 < Date.now()) return null;
    return { ...saved, secret: unhex(saved.secret) };
  } catch {
    return null;
  }
}

const describe = (error: unknown) => {
  if (!(error instanceof SaesameError || error instanceof TransportError || (error as { code?: string }).code)) return 'Something failed. Nothing was granted.';
  const next = codeOf(error) === 'TUNNEL_UNAVAILABLE' ? ' Press the button to try again, or reload for another gateway.' : '';
  return `${codeOf(error)}: ${(error as Error).message}${next}`;
};

const TUNNEL: Record<string, [string, Tone]> = {
  idle: ['Not connected', ''],
  connecting: ['Connecting…', 'wait'],
  ready: ['Connected and verified', 'ok'],
  degraded: ['Connection degraded: the last request went unanswered', 'bad'],
  failed: ['Connection unavailable', 'bad'],
  closed: ['Disconnected', '']
};
let shown = '';

function refresh() {
  const status = client.status;
  if (status !== shown) {
    shown = status;
    say('tunnel', ...TUNNEL[status]!);
    $('tunnel').dataset.state = status;
  }
  const up = status === 'ready' || status === 'degraded';
  const usable = membership && (!membership.practice || membership.ready);
  const member = usable && !membership!.revoking;
  const enable = (id: string, when: unknown) => {
    button(id).disabled = busy || !when;
  };
  $('reload').hidden = !(status === 'closed' || status === 'failed');
  enable('connect', status === 'idle' || status === 'degraded');
  button('connect').textContent = status === 'degraded' ? 'Check the connection' : 'Connect to Nym';
  enable('join', up && (!membership || (membership.practice && !membership.ready)));
  button('join').textContent = membership?.practice && !membership.ready ? 'Check on my membership' : 'Create a practice membership';
  enable('restore', up);
  enable('open', up && usable);
  enable('desk', up && access);
  enable('claim', up && member && membership?.practice);
  enable('again', up && member && membership?.claim);
  enable('outsider', up && usable);
  enable('revoke', up && usable && membership?.practice && !membership.revoked);
  enable('disconnect', up && membership);
}
setInterval(refresh, 700);

async function run(output: string, working: string, work: () => Promise<void>) {
  if (busy) return;
  busy = true;
  say(output, working, 'wait');
  refresh();
  try {
    await work();
  } catch (error) {
    say(output, describe(error), 'bad');
  } finally {
    busy = false;
    refresh();
  }
}

/** Waits for the chain. One unanswered poll is not a failure. */
async function waitFor(stage: PracticeStage, output: string, what: string) {
  const { sessionId, token } = membership!.practice!;
  const started = Date.now();
  let failures = 0;
  for (let i = 0; i < 90; i++) {
    say(output, `${what} (${Math.round((Date.now() - started) / 1000)}s)`, 'wait');
    try {
      const view = await practiceStatus(transport, sessionId, token);
      if (view.stage === stage) return;
      if (view.stage === 'failed') throw Object.assign(new Error('A transaction was rejected.'), { code: 'CHAIN_REJECTED' });
      failures = 0;
    } catch (error) {
      if (codeOf(error) === 'CHAIN_REJECTED' || ++failures > 4) throw error;
    }
    await pause(2500);
  }
  throw Object.assign(new Error('The chain has not confirmed it yet. Try again.'), { code: 'CHAIN_UNAVAILABLE' });
}

async function prove(): Promise<Access> {
  access = await client.proveAccess({ gateId: membership!.gateId, secret: membership!.secret });
  return access;
}
const current = async () => (access && access.expiresAt * 1000 > Date.now() + 10_000 ? access : prove());

interface DeskReply {
  status: number;
  admitted: boolean;
  code?: string;
  epoch?: number;
  validUntil?: number;
  checked?: string[];
  learned?: string;
}

/** This application's own server, reached through the same tunnel: a direct call would show it the member's address. */
async function askDesk(capability: string | null): Promise<DeskReply> {
  const response = await transport.privacyFetch(`${SITE}/api/desk`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(capability ? { authorization: `Bearer ${capability}` } : {}) },
    body: JSON.stringify({ gateId: membership!.gateId })
  });
  const reply = { status: response.status, ...((await response.json()) as Omit<DeskReply, 'status'>) };
  log(`Desk ${reply.admitted ? 'admitted the grant' : `refused: ${reply.code}`}`);
  return reply;
}

/** Runs something that must be refused, and returns how it was refused. */
async function refused(work: () => Promise<unknown>): Promise<string | null> {
  try {
    await work();
    return null;
  } catch (error) {
    return codeOf(error);
  }
}

$('connect').addEventListener('click', () =>
  void run('tunnel', 'Connecting…', async () => {
    try {
      await client.connect();
    } finally {
      shown = '';
    }
  })
);

$('join').addEventListener('click', () =>
  void run('membership', 'Creating your membership…', async () => {
    if (!membership) {
      // Kept until the service answers: a repeated request with the same values returns the same gate.
      const pending = window.sessionStorage.getItem(PENDING);
      const made = pending ? (JSON.parse(pending) as { secret: string; token: string }) : { secret: hex(newHolderSecret()), token: hex(crypto.getRandomValues(new Uint8Array(32))) };
      window.sessionStorage.setItem(PENDING, JSON.stringify(made));
      const secret = unhex(made.secret);
      const token = made.token;
      const tokenHash = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
      const session = await startPractice(transport, commitmentOf(secret).toString(), tokenHash);
      membership = { secret, gateId: session.gateId, practice: { ...session, token } };
      remember();
      window.sessionStorage.removeItem(PENDING);
    }
    await waitFor('ready', 'membership', 'Waiting for BNB testnet to finalize your gate');
    membership.ready = true;
    remember();
    say('membership', 'Your practice membership is ready', 'ok');
  })
);

$('restore').addEventListener('click', () =>
  void run('membership', 'Unlocking…', async () => {
    const file = $<HTMLInputElement>('file').files?.[0];
    const gateId = $<HTMLInputElement>('gate').value.trim();
    if (!file || !/^0x[0-9a-f]{1,64}$/.test(gateId)) return say('membership', 'Choose a backup file and enter the gate identifier.', 'bad');
    const secret = await openCredential(await file.text(), $<HTMLInputElement>('passphrase').value);
    $<HTMLInputElement>('passphrase').value = '';
    window.sessionStorage.removeItem(STORE);
    membership = { secret, gateId: gateId as `0x${string}` };
    access = null;
    say('membership', 'Your credential is unlocked in this tab', 'ok');
  })
);

$('open').addEventListener('click', () =>
  void run('status', 'Reading the group and proving on this device…', async () => {
    $('content').hidden = true;
    const grant = await prove();
    const resource = grant.resources[0];
    if (!resource) return say('status', 'This gate has nothing for this application.', 'bad');
    const page = await client.fetchResource(grant, resource.id);
    $('title').textContent = page.title;
    $('body').textContent = page.body;
    $('content').hidden = false;
    say('status', 'Access granted for five minutes', 'ok');
  })
);

$('desk').addEventListener('click', () =>
  void run('admitted', 'Asking the desk…', async () => {
    $('receipt').hidden = true;
    const reply = await askDesk((await current()).capability);
    if (!reply.admitted) return say('admitted', `The desk refused: ${reply.code}`, 'bad');
    const rows = [
      ['Checked', reply.checked!.join(', ')],
      ['Membership epoch', String(reply.epoch)],
      ['Good until', new Date(reply.validUntil! * 1000).toLocaleTimeString()],
      ['The server learned', reply.learned!]
    ];
    $('receipt').replaceChildren(
      ...rows.map(([term, value]) => {
        const row = document.createElement('div');
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.textContent = term!;
        dd.textContent = value!;
        row.append(dt, dd);
        return row;
      })
    );
    $('receipt').hidden = false;
    say('admitted', 'The desk admitted you', 'ok');
  })
);

$('claim').addEventListener('click', () =>
  void run('ticket', 'Proving on this device…', async () => {
    const { actionId } = membership!.practice!;
    if (!membership!.claim?.operationId) {
      // The claim holds the ticket secret: keep it before sending, so a retry submits the same one.
      membership!.claim ??= await client.prepareClaim({ gateId: membership!.gateId, actionId, secret: membership!.secret });
      remember();
      membership!.claim = await client.submitClaim(membership!.claim);
      remember();
    }
    const started = Date.now();
    for (let i = 0; i < 90; i++) {
      say('ticket', `Relayed. Waiting for BNB testnet to finalize it (${Math.round((Date.now() - started) / 1000)}s)`, 'wait');
      const view = await client.getRedemptionStatus(membership!.claim);
      if (view.status === 'rejected') return say('ticket', `Rejected: ${view.reason}`, 'bad');
      if (view.status === 'confirmed') {
        const onChain = await client.isTicketOnChain(membership!.claim);
        if (!onChain) return say('ticket', 'The service says confirmed, but your ticket is not on chain.', 'bad');
        say('ticket', 'Ticket claimed. Your browser read it back from the contract. ', 'ok');
        if (view.txHash) {
          const link = document.createElement('a');
          link.href = `https://testnet.bscscan.com/tx/${view.txHash}`;
          link.target = '_blank';
          link.rel = 'noreferrer noopener';
          link.textContent = 'See the transaction';
          $('ticket').append(link);
        }
        return;
      }
      await pause(2500);
    }
    say('ticket', 'Not final yet. Press the button again to keep watching.', 'bad');
  })
);

$('again').addEventListener('click', () =>
  void run('ticket', 'Trying a second ticket with the same membership…', async () => {
    const { actionId } = membership!.practice!;
    const code = await refused(async () => client.submitClaim(await client.prepareClaim({ gateId: membership!.gateId, actionId, secret: membership!.secret })));
    if (code === null) return say('ticket', 'A second ticket was accepted. This would be a defect.', 'bad');
    if (code === 'TUNNEL_UNAVAILABLE') throw new TransportError('TUNNEL_UNAVAILABLE', 'The attempt did not get through.');
    say('ticket', code === 'NULLIFIER_USED' ? 'Refused: this membership has already claimed its ticket.' : `Refused: ${code}`, code === 'NULLIFIER_USED' ? 'ok' : 'bad');
  })
);

$('outsider').addEventListener('click', () =>
  void run('refusal', 'Trying with a secret that was never admitted…', async () => {
    const proof = await refused(() => client.proveAccess({ gateId: membership!.gateId, secret: newHolderSecret() }));
    if (proof === 'TUNNEL_UNAVAILABLE') throw new TransportError('TUNNEL_UNAVAILABLE', 'The check did not get through.');
    const desk = await askDesk(null);
    if (proof === null || desk.admitted) return say('refusal', 'A stranger got in. This would be a defect.', 'bad');
    say('refusal', `Stranger refused: no proof can be built (${proof}), and the desk refuses a visitor with no grant (${desk.code}).`, 'ok');
  })
);

$('revoke').addEventListener('click', () =>
  void run('refusal', 'Keeping a fresh grant to test afterwards…', async () => {
    const { sessionId, token } = membership!.practice!;
    if (!membership!.revoking) {
      withdrawn = await prove();
      say('refusal', 'Withdrawing your membership…', 'wait');
      await revokePractice(transport, sessionId, token);
      membership!.revoking = true;
      remember();
    }
    await waitFor('revoked', 'refusal', 'Waiting for the new membership list to be final on chain');
    const held = withdrawn;
    const desk = held ? await askDesk(held.capability) : null;
    const read = held ? await refused(() => client.fetchResource(held, held.resources[0]!.id)) : null;
    const again = await refused(() => client.proveAccess({ gateId: membership!.gateId, secret: membership!.secret }));
    // A request that never arrived proves nothing either way.
    if (read === 'TUNNEL_UNAVAILABLE' || again === 'TUNNEL_UNAVAILABLE') throw new TransportError('TUNNEL_UNAVAILABLE', 'The checks did not get through.');
    membership!.revoked = true;
    remember();
    access = null;
    $('content').hidden = true;
    $('receipt').hidden = true;
    if (desk?.admitted || (held && read === null) || again === null) return say('refusal', 'Withdrawn access still worked. This would be a defect.', 'bad');
    const earlier = held ? `The grant you still held is refused at the desk (${desk!.code}) and at the library (${read}), and` : 'After the reload no earlier grant was held;';
    say('refusal', `Membership withdrawn. ${earlier} a new proof is impossible (${again}).`, 'ok');
  })
);

$('direct').addEventListener('click', () =>
  void run('check', 'Trying…', async () => {
    for (const url of [`${API}/v1/health`, `${SITE}/api/desk`]) {
      try {
        // eslint-disable-next-line no-restricted-globals -- deliberate: the security policy must refuse this
        await fetch(url, { mode: 'no-cors' });
        return say('check', `A direct request to ${new URL(url).host} was allowed. This would be a defect.`, 'bad');
      } catch {
        log(`Direct request to ${new URL(url).host} refused by the browser`);
      }
    }
    say('check', 'Direct request refused by the browser before anything left, for the service and for the desk.', 'ok');
  })
);

$('disconnect').addEventListener('click', () =>
  void run('check', 'Disconnecting…', async () => {
    await client.disconnect();
    $('content').hidden = true;
    const code = await refused(() => client.readGate(membership!.gateId));
    if (code === null) return say('check', 'A protected read succeeded without a tunnel. This would be a defect.', 'bad');
    say('check', `Refused without a tunnel (${code}). Reload to connect again.`, 'ok');
  })
);

$('reload').addEventListener('click', () => location.reload());

membership = recall();
if (membership) say('membership', membership.revoked ? 'Your practice membership was withdrawn. Open a new tab to start again.' : 'Your practice membership is still here. Connect to use it.', 'ok');
refresh();
