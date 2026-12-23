/**
 * The reading room. The text is never part of this application: it is fetched from the gate
 * service, through the mixnet, against a current grant, and dropped when the grant ends.
 */
import { read } from '../actions.js';
import { cover, PUBLICATIONS, type Publication } from '../catalogue.js';
import { store } from '../store.js';
import { button, h, link, live, notice, remaining } from '../ui.js';
import { needCard, page, withdrawnPanel } from './shared.js';

/** Plain text with blank lines between paragraphs and "## " before a subheading. Never markup. */
function prose(body: string): HTMLElement[] {
  return body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => (block.startsWith('## ') ? h('h2', null, block.slice(3)) : h('p', null, block)));
}

/** locked, loading, authorized, expired, revoked or unavailable. */
function room(publication: Publication) {
  const { member, access } = store;
  const task = `read:${publication.id}`;
  const view = store.bodies.get(publication.id);
  const state = (name: string, ...children: Parameters<typeof h>[2][]) => h('div', { class: 'reading', 'data-state': name, id: 'reading-state' }, ...children);

  if (!member) return state('locked', needCard('This publication opens to members.'));
  if (member.stage === 'withdrawn') return state('revoked', withdrawnPanel());
  if (member.stage !== 'ready') return state('locked', h('p', null, 'Your card is still being recorded. ', link('#/join', 'See progress')));
  if (view && access) {
    return state(
      'authorized',
      h('article', { class: 'prose' }, ...prose(view.body)),
      h('p', { class: 'small' }, `Fetched through the mixnet with a visit slip that lasts ${remaining(access.expiresAt)} more. When it ends the text is put away.`)
    );
  }
  if (store.busy(task)) return state('loading', h('div', { class: 'skeleton', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'), h('i')));

  const failed = store.tasks[task]?.tone === 'bad';
  const name = store.lapsed ? 'expired' : failed ? 'unavailable' : 'locked';
  return state(
    name,
    h(
      'div',
      { class: 'panel panel--locked' },
      h('h2', null, { expired: 'Your visit slip ran out', unavailable: 'Not available just now', locked: 'Closed until you show your card' }[name]),
      h('p', null, name === 'expired' ? 'The text was put away. Prove membership again to open it.' : 'Your device proves membership without saying which card is yours. The first proof also has to build the tunnel, so it takes longest.'),
      h('p', { class: 'actions' }, button('open', name === 'locked' ? 'Open this publication' : 'Try again', () => void read(publication.id)))
    )
  );
}

export function readPage(id: string): HTMLElement {
  const publication = PUBLICATIONS.find((p) => p.id === id);
  if (!publication) {
    return page('read-page', h('header', { class: 'heading' }, h('h1', { tabindex: '-1' }, 'No such publication')), h('p', null, link('#/shelf', 'Back to the shelf')));
  }
  // With a slip already in hand, opening the page is asking to read it.
  if (store.member?.stage === 'ready' && store.access && !store.bodies.has(id)) queueMicrotask(() => void read(id));
  return page(
    'read-page',
    h('p', null, link('#/shelf', '← The shelf')),
    h('header', { class: 'title-block' }, cover(publication), h('div', null, h('p', { class: 'kicker' }, publication.category), h('h1', { tabindex: '-1' }, publication.title), h('p', { class: 'lede' }, publication.blurb))),
    notice(`read:${publication.id}`),
    live(() => room(publication))
  );
}
