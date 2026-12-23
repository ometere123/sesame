/**
 * Everything a member can do. Each action belongs to a task in the store, so it keeps running and
 * reporting while the visitor reads another page. Protected requests go only through the one Nym
 * transport; if it is not there, they fail and nothing else is tried.
 */
import {
  commitmentOf,
  newHolderSecret,
  openCredential,
  openRecord,
  sealCredential,
  sealRecord,
  TransportError,
  type Access,
  type SealedRecord
} from '@saesame/sdk';
import { API, SITE } from './config.js';
import { practiceStatus, revokePractice, startPractice, type PracticeStage } from './practice.js';
import { arrival, AUTOMATIC_RELOADS, reloadForAnotherGateway } from './reconnect.js';
import { client, note, transport } from './saesame.js';
import { store, type Member, type Receipt, type Reservation, type Slip } from './store.js';
import { deviceCard, drop, keep, keepOnDevice, recall, removeFromDevice } from './vault.js';

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (value: string) => Uint8Array.from(value.match(/../g) ?? [], (b) => parseInt(b, 16));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const codeOf = (error: unknown) => (error as { code?: string }).code ?? 'INTERNAL';
const blocked = (code: string | null) => code === 'TUNNEL_UNAVAILABLE' || code === 'TUNNEL_TIMEOUT';
const failure = (code: string, message: string) => Object.assign(new Error(message), { code });

const PLAIN: Record<string, string> = {
  TUNNEL_UNAVAILABLE: 'The request did not get through the mixnet. Nothing was sent by any other route. Try again, or reload for another gateway.',
  TUNNEL_TIMEOUT: 'The mixnet did not answer in time. Nothing was sent by any other route. Try again, or reload for another gateway.',
  PASS_INVALID: 'That reviewer pass is used, expired or not recognised. You can paste another, or join through the public queue.',
  RATE_LIMITED: 'The library is busy just now. Try again in a minute.',
  BUDGET_EXHAUSTED: 'There is no testnet gas left for new practice cards at the moment.',
  CHAIN_UNAVAILABLE: 'BNB testnet did not answer. Nothing was granted. Try again.',
  STALE_ROOT: 'The membership list changed. Prove membership again.',
  REVOKED: 'This card is not on the current membership list.',
  NULLIFIER_USED: 'This card has already reserved a place.',
  CAPACITY_REACHED: 'Every place has been taken.',
  ACTION_CLOSED: 'Reservations have closed.',
  GATE_PAUSED: 'The library has paused this gate.',
  CAPABILITY_EXPIRED: 'Your visit slip ran out. Prove membership again.',
  NOT_FOUND: 'The library no longer knows that.'
};

export function describe(error: unknown): string {
  const code = (error as { code?: string }).code;
  if (!code) return 'Something failed. Nothing was granted.';
  return `${PLAIN[code] ?? (error as Error).message} (${code})`;
}

/** Runs one task at a time per name, and turns any failure into a message. */
async function run(task: string, working: string, work: (say: (message: string, tone?: 'ok' | 'bad' | 'wait' | '') => void) => Promise<void>): Promise<void> {
  if (store.busy(task)) return;
  store.tasks[task] = { busy: true, message: working, tone: 'wait' };
  store.changed();
  try {
    await work((message, tone = 'wait') => store.say(task, message, tone));
  } catch (error) {
    const code = codeOf(error);
    if (code === 'CAPABILITY_EXPIRED' || code === 'STALE_ROOT') endGrant();
    store.say(task, describe(error), 'bad');
  } finally {
    store.tasks[task]!.busy = false;
    store.tunnel = client.status;
    store.changed();
  }
}

export function endGrant(): void {
  if (!store.access) return;
  store.access = null;
  store.bodies.clear();
  store.lapsed = true;
  store.changed();
}

/* --- what survives a reload --- */

interface Saved {
  secret: string;
  gateId: `0x${string}`;
  practice?: NonNullable<Member['practice']>;
  stage: Member['stage'];
  reservation: Reservation | null;
  receipts: Receipt[];
}

async function persist(): Promise<void> {
  const { member } = store;
  if (!member) return drop('member');
  const saved: Saved = { secret: hex(member.secret), gateId: member.gateId, ...(member.practice ? { practice: member.practice } : {}), stage: member.stage, reservation: store.reservation, receipts: store.receipts };
  await keep('member', saved);
  await refreshKept();
}

/* --- the copy kept on this device --- */

/** What travels with the card, sealed under the card's own secret rather than the passphrase. */
const sealedRecord = (member: Member) => sealRecord(member.secret, { ...(member.practice ? { practice: member.practice } : {}), stage: member.stage, reservation: store.reservation });

/** The kept file, if it is this card: only this card's secret opens its record. */
async function keptCopyOf(member: Member): Promise<Record<string, unknown> | null> {
  const text = deviceCard();
  if (!text) return null;
  try {
    const file = JSON.parse(text) as Backup & Record<string, unknown>;
    await openRecord(member.secret, file.record!);
    return file;
  } catch {
    return null;
  }
}

/** A reservation made after the card was kept must be in the kept copy, or its ticket is lost. */
async function refreshKept(): Promise<void> {
  const member = store.member;
  const file = member && (await keptCopyOf(member));
  if (!member || !file) return;
  try {
    keepOnDevice(JSON.stringify({ ...file, record: await sealedRecord(member) }));
  } catch {
    // Storage refused the update; the older copy still opens the card.
  }
}

async function cardFile(passphrase: string): Promise<string> {
  const member = store.member!;
  const sealed = await sealCredential(member.secret, passphrase);
  return JSON.stringify({ ...sealed, gateId: member.gateId, record: await sealedRecord(member) });
}

export async function restoreTab(): Promise<void> {
  const saved = await recall<Saved>('member');
  if (saved) {
    // A practice session that has ended can no longer be managed; the card itself still works.
    const practice = saved.practice && saved.practice.expiresAt * 1000 > Date.now() ? saved.practice : undefined;
    store.member = { secret: unhex(saved.secret), gateId: saved.gateId, ...(practice ? { practice } : {}), stage: saved.stage };
    store.reservation = saved.reservation;
    store.receipts = saved.receipts;
  }
  store.pass ??= await recall<string>('pass');
  store.changed();
}

/** A reviewer pass arrives in the address's fragment, which browsers never send to a server. */
export async function holdPass(pass: string | null): Promise<void> {
  store.pass = pass;
  if (store.tasks.join && !store.busy('join')) delete store.tasks.join;
  if (pass) await keep('pass', pass);
  else drop('pass');
  store.changed();
}

/* --- the tunnel --- */

async function openTunnel(say: (message: string) => void): Promise<void> {
  try {
    await client.connect();
  } catch (error) {
    // A degraded tunnel may recover in place. One that never came up needs another page.
    const attempt = client.status === 'degraded' ? null : reloadForAnotherGateway(store.busy('join'));
    if (attempt === null) throw error;
    say(`This Nym gateway did not work. Reloading to try another, ${attempt} of ${AUTOMATIC_RELOADS}. Nothing was sent by any other route.`);
    return new Promise(() => {});
  }
}

/** Connects by itself on a page opened to try another gateway, and goes on with a card being made. */
export function resumeAfterReload(): void {
  const before = arrival();
  if (before) void (before.joining ? join() : connect());
}

async function ensureConnected(say: (message: string) => void): Promise<void> {
  if (client.status === 'ready' || client.status === 'degraded') return;
  // Recorded runs: evidence/public in the Saesame repository.
  say('Building a tunnel through the Nym mixnet. Recorded runs took 5 to 15 seconds; a slow gateway takes longer…');
  await openTunnel(say);
  store.tunnel = client.status;
  store.changed();
}

export const connect = () =>
  run('connect', 'Building a tunnel through the Nym mixnet…', async (say) => {
    // Pressed again on a degraded tunnel, this checks whether it has recovered.
    await openTunnel(say);
    say('Connected. Protected requests now leave through the mixnet.', 'ok');
    if (store.reservation?.claim.operationId && store.reservation.status !== 'rejected' && !store.reservation.onChain) void reserve();
  });

/* --- membership --- */

const RECEIPT_NAMES: Record<string, string> = {
  create_gate: 'Your library’s membership list was recorded',
  register_action: 'The event register was opened',
  advance_root: 'A new membership list was recorded',
  redeem: 'Your place was recorded'
};

/** Waits for the chain. One unanswered poll is not a failure. */
async function waitFor(stage: PracticeStage, say: (message: string) => void, what: string): Promise<void> {
  const { sessionId, token } = store.member!.practice!;
  const started = Date.now();
  let failures = 0;
  for (let i = 0; i < 90; i++) {
    say(`${what} (${Math.round((Date.now() - started) / 1000)} s)`);
    try {
      const view = await practiceStatus(transport, sessionId, token);
      for (const operation of view.operations) {
        if (operation.txHash && !store.receipts.some((r) => r.txHash === operation.txHash)) {
          store.receipts = [...store.receipts, { what: RECEIPT_NAMES[operation.kind] ?? operation.kind, txHash: operation.txHash }];
        }
      }
      if (view.stage === stage) return;
      if (view.stage === 'failed') throw failure('CHAIN_REJECTED', 'A transaction was rejected.');
      failures = 0;
    } catch (error) {
      if (codeOf(error) === 'CHAIN_REJECTED' || ++failures > 4) throw error;
    }
    await pause(2500);
  }
  throw failure('CHAIN_UNAVAILABLE', 'The chain has not confirmed it yet. Try again.');
}

export const join = () =>
  run('join', 'Preparing your card…', async (say) => {
    await ensureConnected(say);
    if (!store.member) {
      // Kept until the service answers: a repeated request with the same values returns the same card.
      const made = (await recall<{ secret: string; token: string }>('pending')) ?? { secret: hex(newHolderSecret()), token: hex(crypto.getRandomValues(new Uint8Array(32))) };
      await keep('pending', made);
      say(store.pass ? 'Presenting your reviewer pass…' : 'Asking for a card. The public queue may ask your device for a moment of work…');
      const secret = unhex(made.secret);
      const tokenHash = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(made.token))));
      const session = await startPractice(transport, commitmentOf(secret).toString(), tokenHash, store.pass).catch(async (error: unknown) => {
        if (codeOf(error) === 'PASS_INVALID') await holdPass(null);
        throw error;
      });
      await holdPass(null);
      store.member = { secret, gateId: session.gateId, practice: { ...session, token: made.token }, stage: 'creating' };
      store.access = null;
      store.bodies.clear();
      store.reservation = store.slip = store.withdrawal = null;
      store.receipts = [];
      store.lapsed = false;
      await persist();
      drop('pending');
    }
    if (store.member.stage === 'creating') {
      await waitFor('ready', say, 'Waiting for BNB testnet to finalize your membership list');
      store.member.stage = 'ready';
      await persist();
    }
    say('Your library card is ready.', 'ok');
  });

interface Backup {
  gateId?: string;
  record?: SealedRecord;
}

/** Opens a card file, whether it came from a download or from this device's kept copy. */
async function openCard(text: string, passphrase: string, typedGate: string, say: (message: string, tone?: 'ok' | 'bad') => void): Promise<void> {
  const secret = await openCredential(text, passphrase);
  const extras = JSON.parse(text) as Backup;
  const gateId = (extras.gateId ?? typedGate.trim()) as `0x${string}`;
  if (!/^0x[0-9a-f]{1,64}$/.test(gateId)) return say('This file does not name its library. Enter the gate identifier too.', 'bad');
  const kept = extras.record ? await openRecord<{ practice?: NonNullable<Member['practice']>; stage?: Member['stage']; reservation?: Reservation | null }>(secret, extras.record) : null;
  const practice = kept?.practice && kept.practice.expiresAt * 1000 > Date.now() ? kept.practice : undefined;
  drop('member');
  store.member = { secret, gateId, stage: kept?.stage ?? 'ready', ...(practice ? { practice } : {}) };
  store.reservation = kept?.reservation ?? null;
  store.access = store.slip = store.withdrawal = null;
  store.bodies.clear();
  store.receipts = [];
  store.lapsed = false;
  await persist();
  say('Your card is unlocked in this tab.', 'ok');
}

export const restore = (file: File | undefined, passphrase: string, typedGate: string) =>
  run('restore', 'Unlocking…', async (say) => {
    if (!file) return say('Choose your card file first.', 'bad');
    if (file.size > 20_000) return say('That is not a card file.', 'bad');
    await openCard(await file.text(), passphrase, typedGate, say);
  });

export const openKept = (passphrase: string) =>
  run('restore', 'Unlocking…', async (say) => {
    const text = deviceCard();
    if (!text) return say('No card is kept on this device.', 'bad');
    await openCard(text, passphrase, '', say);
  });

export const keepCard = (passphrase: string) =>
  run('backup', 'Encrypting your card…', async (say) => {
    const file = await cardFile(passphrase);
    try {
      keepOnDevice(file);
    } catch {
      return say('This browser would not keep the card. Download the file instead.', 'bad');
    }
    say('Kept on this device. It opens only with your passphrase.', 'ok');
  });

export function removeKept(): void {
  removeFromDevice();
  delete store.tasks.backup;
  store.changed();
}

export const backup = (passphrase: string) =>
  run('backup', 'Encrypting your card…', async (say) => {
    const url = URL.createObjectURL(new Blob([await cardFile(passphrase)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'field-library-card.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    say('Saved. Without the passphrase the file cannot be opened.', 'ok');
  });

export function forget(): void {
  drop('member');
  drop('pending');
  store.member = null;
  store.access = store.slip = store.withdrawal = store.reservation = null;
  store.bodies.clear();
  store.receipts = [];
  store.lapsed = false;
  store.tasks = store.tasks.connect ? { connect: store.tasks.connect } : {};
  store.changed();
}

/* --- reading --- */

async function prove(): Promise<Access> {
  store.access = await client.proveAccess({ gateId: store.member!.gateId, secret: store.member!.secret });
  store.lapsed = false;
  store.changed();
  return store.access;
}
const grant = async () => (store.access && store.access.expiresAt * 1000 > Date.now() + 10_000 ? store.access : prove());

export const unlock = () =>
  run('unlock', 'Proving your membership on this device…', async (say) => {
    await ensureConnected(say);
    say('Proving your membership on this device…');
    await prove();
    say('', '');
  });

export const read = (id: string) =>
  run(`read:${id}`, 'Opening…', async (say) => {
    await ensureConnected(say);
    say('Proving your membership on this device…');
    const access = await grant();
    if (!access.resources.some((r) => r.id === id)) return say('Your card does not include this publication.', 'bad');
    say('Fetching the publication through the mixnet…');
    store.bodies.set(id, await client.fetchResource(access, id));
    say('', '');
  });

/* --- the desk: this application's own server --- */

/** Reached through the same tunnel: a direct call would show it the member's address. */
async function askDesk(capability: string | null): Promise<Slip> {
  const response = await transport.privacyFetch(`${SITE}/api/desk`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(capability ? { authorization: `Bearer ${capability}` } : {}) },
    body: JSON.stringify({ gateId: store.member!.gateId })
  });
  const reply = { ...((await response.json()) as Omit<Slip, 'status'>), status: response.status };
  note(`Desk ${reply.admitted ? 'admitted the grant' : `refused: ${reply.code}`}`);
  return reply;
}

export const checkIn = () =>
  run('desk', 'Asking the desk…', async (say) => {
    await ensureConnected(say);
    say('Proving your membership on this device…');
    const access = await grant();
    say('Showing your slip at the desk…');
    store.slip = await askDesk(access.capability);
    say(store.slip.admitted ? 'The desk admitted you.' : `The desk refused: ${store.slip.code}`, store.slip.admitted ? 'ok' : 'bad');
  });

/* --- the event: one place per card, enforced on BNB testnet --- */

const WAITING: Record<string, string> = {
  waiting: 'Handed to the relayer',
  sent: 'Sent to BNB testnet',
  'on-chain': 'On chain, waiting for the block to be final'
};

async function follow(say: (message: string, tone?: 'ok' | 'bad') => void): Promise<void> {
  const reservation = store.reservation!;
  const started = Date.now();
  let failures = 0;
  for (let i = 0; i < 110; i++) {
    say(`${WAITING[reservation.stage ?? ''] ?? 'Waiting for BNB testnet to finalize your place'} (${Math.round((Date.now() - started) / 1000)} s)`);
    try {
      const view = await client.getRedemptionStatus(reservation.claim);
      reservation.status = view.status;
      reservation.stage = (view as { stage?: string }).stage;
      if (view.txHash) reservation.txHash = view.txHash;
      if (view.reason) reservation.reason = view.reason;
      if (view.status === 'confirmed') reservation.onChain = await client.isTicketOnChain(reservation.claim);
      await persist();
      store.changed();
      if (view.status === 'rejected') return say(`The chain rejected the reservation: ${view.reason ?? 'no reason given'}.`, 'bad');
      if (reservation.onChain) return say('Your place is confirmed. This browser read it back from the contract.', 'ok');
      failures = 0;
    } catch (error) {
      if (++failures > 4) throw error;
    }
    await pause(2000);
  }
  say('Not final yet. Check again in a little while.', 'bad');
}

export const reserve = () =>
  run('reserve', 'Preparing your reservation…', async (say) => {
    await ensureConnected(say);
    const member = store.member!;
    if (store.reservation?.status === 'rejected') store.reservation = null;
    if (!store.reservation) {
      const actionId = member.practice?.actionId ?? (await client.getPolicy(member.gateId)).actions[0]?.id;
      if (!actionId) return say('This library has no event open.', 'bad');
      say('Proving on this device that you may reserve…');
      // The claim holds the ticket secret: keep it before sending, so a retry submits the same one.
      store.reservation = { claim: await client.prepareClaim({ gateId: member.gateId, actionId, secret: member.secret }) };
      await persist();
    }
    const reservation = store.reservation;
    if (!reservation.claim.operationId) {
      say('Sending to the library’s relayer…');
      try {
        const submitted = await client.submitClaim(reservation.claim);
        reservation.claim = submitted;
        reservation.status = submitted.status;
      } catch (error) {
        // A refusal is final for this proof. A lost answer is not: the same claim is sent again.
        if (!blocked(codeOf(error)) && codeOf(error) !== 'CHAIN_UNAVAILABLE') {
          store.reservation = null;
          await persist();
        }
        throw error;
      }
      await persist();
      store.changed();
    }
    await follow(say);
  });

/** Runs something that must be refused, and returns how it was refused. */
async function refusal(work: () => Promise<unknown>): Promise<string | null> {
  try {
    await work();
    return null;
  } catch (error) {
    return codeOf(error);
  }
}

export const reserveAgain = () =>
  run('again', 'Trying to reserve a second place with the same card…', async (say) => {
    await ensureConnected(say);
    const { gateId, secret } = store.member!;
    const { actionId } = store.reservation!.claim;
    const code = await refusal(async () => client.submitClaim(await client.prepareClaim({ gateId, actionId, secret })));
    if (code === null) return say('A second place was accepted. This would be a defect.', 'bad');
    if (blocked(code)) throw new TransportError('TUNNEL_UNAVAILABLE', 'The attempt did not get through.');
    say(code === 'NULLIFIER_USED' ? 'Refused: this card has already reserved its place.' : `Refused: ${code}`, code === 'NULLIFIER_USED' ? 'ok' : 'bad');
  });

/* --- refusals --- */

export const tryAsStranger = () =>
  run('stranger', 'Trying with a secret that was never admitted…', async (say) => {
    await ensureConnected(say);
    const proof = await refusal(() => client.proveAccess({ gateId: store.member!.gateId, secret: newHolderSecret() }));
    if (blocked(proof)) throw new TransportError('TUNNEL_UNAVAILABLE', 'The check did not get through.');
    const desk = await askDesk(null);
    if (proof === null || desk.admitted) return say('A stranger got in. This would be a defect.', 'bad');
    say(`Stranger refused: no proof can be built (${proof}), and the desk turns away a visitor with no grant (${desk.code}).`, 'ok');
  });

/** The grant held at the moment of withdrawal, to show that it stops working. */
let held: Access | null = null;

export const withdraw = () =>
  run('withdraw', 'Keeping a current slip to test afterwards…', async (say) => {
    await ensureConnected(say);
    const member = store.member!;
    const { sessionId, token } = member.practice!;
    if (member.stage === 'ready') {
      held = await prove();
      say('Withdrawing your card from the membership list…');
      await revokePractice(transport, sessionId, token);
      member.stage = 'withdrawing';
      await persist();
    }
    await waitFor('revoked', say, 'Waiting for the new membership list to be final on chain');
    say('Checking that the old access no longer works…');
    const desk = held ? await askDesk(held.capability) : null;
    const reading = held ? await refusal(() => client.fetchResource(held!, held!.resources[0]!.id)) : null;
    const proof = await refusal(() => client.proveAccess({ gateId: member.gateId, secret: member.secret }));
    // A request that never arrived proves nothing either way.
    if (blocked(reading) || blocked(proof)) throw new TransportError('TUNNEL_UNAVAILABLE', 'The checks did not get through.');
    member.stage = 'withdrawn';
    // A withdrawn card proves nothing, so there is no reason to keep its copy.
    if (await keptCopyOf(member)) removeFromDevice();
    store.access = store.slip = null;
    store.bodies.clear();
    store.lapsed = false;
    await persist();
    if (desk?.admitted || (held && reading === null) || proof === null) return say('Withdrawn access still worked. This would be a defect.', 'bad');
    store.withdrawal = { desk: desk?.code ?? null, read: reading, proof };
    const earlier = held ? `The slip you still held is refused at the desk (${desk!.code}) and at the shelf (${reading}), and` : 'No earlier slip was held after the reload;';
    say(`Card withdrawn. ${earlier} a new proof is impossible (${proof}).`, 'ok');
  });

export const tryDirect = () =>
  run('direct', 'Trying to reach the service without the mixnet…', async (say) => {
    for (const url of [`${API}/v1/health`, `${SITE}/api/desk`]) {
      try {
        // eslint-disable-next-line no-restricted-globals -- deliberate: the security policy must refuse this
        await fetch(url, { mode: 'no-cors' });
        return say(`A direct request to ${new URL(url).host} was allowed. This would be a defect.`, 'bad');
      } catch {
        note(`Direct request to ${new URL(url).host} refused by the browser`);
      }
    }
    say('Direct request refused by the browser before anything left, for the gate service and for the desk.', 'ok');
  });

export const disconnect = () =>
  run('disconnect', 'Disconnecting…', async (say) => {
    await client.disconnect();
    endGrant();
    const code = await refusal(() => client.readGate(store.member?.gateId ?? `0x${'0'.repeat(63)}1`));
    if (code === null) return say('A protected read succeeded without a tunnel. This would be a defect.', 'bad');
    say(`Refused without a tunnel (${code}). Reload to connect again.`, 'ok');
  });
