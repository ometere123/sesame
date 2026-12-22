import { checkIn } from '../actions.js';
import { store } from '../store.js';
import { button, clock, h, live, notice } from '../ui.js';
import { heading, needCard, page, withdrawnPanel } from './shared.js';

function counter() {
  const { member } = store;
  if (!member) return needCard('The desk admits members who can show a visit slip.');
  if (member.stage === 'withdrawn') return withdrawnPanel();
  if (member.stage !== 'ready') return h('p', null, 'Your card is still being recorded.');
  return h('p', { class: 'actions' }, button('desk', 'Check in at the desk', () => void checkIn(), { busy: store.busy('desk') }));
}

function slip() {
  const s = store.slip;
  if (!s) return null;
  if (!s.admitted) return h('div', { class: 'slip slip--refused', id: 'slip' }, h('h2', null, 'Turned away'), h('p', null, `The desk refused with ${s.code}.`));
  const lasting = s.validUntil! * 1000 > Date.now();
  return h(
    'div',
    { class: 'slip', id: 'slip' },
    h('p', { class: 'kicker' }, 'Field Library visit slip'),
    h('h2', null, lasting ? 'Admitted' : 'This slip has run out'),
    h(
      'dl',
      { class: 'facts' },
      h('div', null, h('dt', null, 'Good until'), h('dd', null, `${clock(s.validUntil!)}, a few minutes from proving`)),
      h('div', null, h('dt', null, 'Membership list'), h('dd', null, `Version ${s.epoch}`)),
      h('div', null, h('dt', null, 'The desk learned'), h('dd', null, s.learned ?? 'That the holder is a member'))
    ),
    h('p', { class: 'small' }, 'What the desk’s own server checked:'),
    h('ul', { class: 'checks' }, ...(s.checked ?? []).map((c) => h('li', null, c)))
  );
}

export function deskPage(): HTMLElement {
  return page(
    'desk-page',
    heading('Check in', 'The front desk', 'The desk is this library’s own server, not the gate service. It takes your visit slip, checks it for itself and reads the membership list from BNB testnet. Your browser cannot talk it round.'),
    live(counter),
    notice('desk'),
    live(slip)
  );
}
