import { unlock } from '../actions.js';
import { cover, PUBLICATIONS } from '../catalogue.js';
import { store } from '../store.js';
import { button, h, link, live, notice, pictureLink, remaining } from '../ui.js';
import { heading, needCard, page, withdrawnPanel } from './shared.js';

/** What stands between the visitor and the shelf, said once above it. */
function door() {
  const { member, access } = store;
  if (!member) return needCard('The titles are public. Reading them takes membership.');
  if (member.stage === 'withdrawn') return withdrawnPanel();
  if (member.stage !== 'ready') return h('div', { class: 'panel' }, h('p', null, 'Your card is still being recorded.'), h('p', { class: 'actions' }, link('#/join', 'See progress', 'button button--quiet')));
  if (access) return h('p', { class: 'slip-line', id: 'shelf-open' }, 'Shelf unlocked. Your visit slip lasts ', h('strong', null, remaining(access.expiresAt)), ' more.');
  return h(
    'div',
    { class: 'panel' },
    h('p', null, store.lapsed ? 'Your visit slip ran out. Prove membership again to carry on reading.' : 'Your device will show that you hold a card on the list, without saying which one.'),
    h('p', { class: 'actions' }, button('unlock', 'Unlock the shelf', () => void unlock(), { busy: store.busy('unlock') }))
  );
}

function volumes() {
  const granted = new Set(store.access?.resources.map((r) => r.id));
  return h(
    'ul',
    { class: 'shelf shelf--full' },
    ...PUBLICATIONS.map((p) => {
      const open = granted.has(p.id);
      return h(
        'li',
        { 'data-state': open ? 'open' : 'locked' },
        pictureLink(`#/read/${p.id}`, cover(p), 'shelf__cover'),
        h(
          'div',
          null,
          h('p', { class: 'kicker' }, p.category),
          h('h2', null, link(`#/read/${p.id}`, p.title)),
          h('p', null, p.blurb),
          h('p', { class: 'small' }, `${p.minutes} min read · `, h('span', { class: open ? 'lock lock--open' : 'lock' }, open ? 'Unlocked' : 'Members only'))
        )
      );
    })
  );
}

export function shelfPage(): HTMLElement {
  return page('shelf-page', heading('For members', 'The shelf'), live(door), notice('unlock'), live(volumes));
}
