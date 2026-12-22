/** A members' event where a contract, not this application, allows one place per card. */
import { reserve, reserveAgain } from '../actions.js';
import { ACTION_GATE } from '../config.js';
import { store, type Reservation } from '../store.js';
import { button, explorer, h, live, notice } from '../ui.js';
import { heading, needCard, page, withdrawnPanel } from './shared.js';

const STAGES: ReadonlyArray<[string, string]> = [
  ['Proved', 'Your device showed it may reserve'],
  ['Sent', 'The library’s relayer has it and pays the gas'],
  ['Pending', 'A transaction is waiting on BNB testnet'],
  ['Finalized', 'Confirmed in a block the chain will not reverse']
];

/** How far the reservation has got, as an index into STAGES; -1 before anything. */
function reached(reservation: Reservation | null): number {
  if (!reservation) return -1;
  if (reservation.status === 'confirmed' || reservation.onChain) return 3;
  if (reservation.status === 'submitted' || reservation.status === 'reconciling') return 2;
  return reservation.claim.operationId ? 1 : 0;
}

function progress() {
  const at = reached(store.reservation);
  const rejected = store.reservation?.status === 'rejected';
  return h(
    'ol',
    { class: 'timeline', id: 'timeline' },
    ...STAGES.map(([name, meaning], i) =>
      h('li', { 'data-state': rejected && i === 2 ? 'rejected' : i <= at ? 'done' : 'todo' }, h('strong', null, rejected && i === 2 ? 'Rejected' : name), h('span', null, meaning))
    )
  );
}

function desk() {
  const { member, reservation } = store;
  if (reservation?.onChain) {
    return h(
      'div',
      { class: 'ticket', id: 'ticket' },
      h('p', { class: 'kicker' }, 'Demonstration ticket · BNB testnet'),
      h('h2', null, 'One place reserved'),
      h('p', null, 'An evening in the margins'),
      reservation.txHash ? h('p', null, 'Receipt ', explorer('tx', reservation.txHash)) : null,
      h(
        'dl',
        { class: 'facts' },
        h('div', null, h('dt', null, 'What the chain recorded'), h('dd', null, 'A one-way code that stops this card reserving twice, and a fingerprint of your ticket secret.')),
        h('div', null, h('dt', null, 'What it did not'), h('dd', null, 'Your name, your card, or which member you are.'))
      ),
      h('p', { class: 'actions' }, button('again', 'Try to reserve a second place', () => void reserveAgain(), { quiet: true, busy: store.busy('again') }))
    );
  }
  if (!member) return needCard('Reserving a place takes membership.');
  if (member.stage === 'withdrawn') return withdrawnPanel();
  if (member.stage !== 'ready') return h('p', null, 'Your card is still being recorded.');
  const rejected = reservation?.status === 'rejected';
  return h(
    'p',
    { class: 'actions' },
    button('reserve', !reservation ? 'Reserve my place' : rejected ? 'Try again' : reservation.claim.operationId ? 'Check on my reservation' : 'Send it again', () => void reserve(), { busy: store.busy('reserve') })
  );
}

export function eventsPage(): HTMLElement {
  return page(
    'events-page',
    heading('Members’ events', 'An evening in the margins', 'Readers bring one passage and the note they wrote beside it. One place per card.'),
    h('p', { class: 'badge badge--plain' }, 'This event is invented. Nothing is held for anyone in the world; the reservation on testnet is real.'),
    h(
      'div',
      { class: 'split' },
      h('section', null, live(desk), notice('reserve'), notice('again'), live(progress)),
      h(
        'aside',
        { class: 'panel' },
        h('h2', null, 'Why a contract decides'),
        h('p', null, 'A list of who has reserved would be a list of who is coming. Instead the contract on BNB Smart Chain testnet keeps one code per card per event. It can tell that a code was used before, and nothing about whose it is.'),
        h('p', null, 'The library cannot quietly give a second place, and cannot take yours back.'),
        h('p', { class: 'small' }, 'Contract ', explorer('address', ACTION_GATE))
      )
    )
  );
}
