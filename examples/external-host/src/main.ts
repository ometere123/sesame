/**
 * Field Library: a members' library that admits holders through Saesame.
 *
 * One page application with hash routes, so moving around reloads nothing: there is one Nym
 * tunnel, one SDK client and one state, and they outlive every page.
 */
import '@fontsource-variable/newsreader/wght.css';
import '@fontsource-variable/newsreader/wght-italic.css';
import '@fontsource-variable/public-sans/wght.css';
import './style.css';
import { endGrant, holdPass, restoreTab, resumeAfterReload } from './actions.js';
import { cardPage } from './pages/card.js';
import { deskPage } from './pages/desk.js';
import { eventsPage } from './pages/events.js';
import { home } from './pages/home.js';
import { joinPage, passFrom } from './pages/join.js';
import { readPage } from './pages/read.js';
import { connectionPill, connectNotice } from './pages/shared.js';
import { shelfPage } from './pages/shelf.js';
import { technologyPage } from './pages/technology.js';
import { client } from './saesame.js';
import { store } from './store.js';
import { external, h, link } from './ui.js';

const ROUTES: Record<string, [string, (argument: string) => HTMLElement]> = {
  '': ['A members’ library', home],
  join: ['Get a card', joinPage],
  shelf: ['The shelf', shelfPage],
  read: ['Reading room', readPage],
  desk: ['The front desk', deskPage],
  events: ['Events', eventsPage],
  card: ['My card', cardPage],
  technology: ['What you can verify', technologyPage]
};

const NAV: ReadonlyArray<[string, string]> = [
  ['shelf', 'Shelf'],
  ['desk', 'Desk'],
  ['events', 'Events'],
  ['card', 'My card']
];

const nav = h('nav', { 'aria-label': 'Main' }, ...NAV.map(([route, label]) => h('a', { href: `#/${route}`, 'data-route': route }, label)));
const main = h('main', { id: 'main', tabindex: '-1' });

/** A reviewer link ends in #pass=…: take the pass, then clear it from the address bar. */
function takePass(): void {
  if (!location.hash.includes('pass=')) return;
  const pass = passFrom(location.hash.slice(location.hash.indexOf('pass=')));
  history.replaceState(null, '', `${location.pathname}${location.search}#/join`);
  if (pass) void holdPass(pass);
}

function current(): [string, string] {
  const [route = '', argument = ''] = location.hash.replace(/^#\/?/, '').split('/');
  return ROUTES[route] ? [route, argument] : ['', ''];
}

function render(moved: boolean): void {
  takePass();
  const [route, argument] = current();
  const [title, build] = ROUTES[route]!;
  document.title = `${title} · Field Library`;
  for (const anchor of nav.querySelectorAll('a')) {
    const here = anchor.dataset.route === route || (route === 'read' && anchor.dataset.route === 'shelf');
    if (here) anchor.setAttribute('aria-current', 'page');
    else anchor.removeAttribute('aria-current');
  }
  main.replaceChildren(build(argument));
  store.changed();
  if (moved) {
    window.scrollTo(0, 0);
    main.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }
}

async function start(): Promise<void> {
  takePass();
  // The circuit files come from this site, outside the tunnel. Asked for now, the request does not
  // say when a card is used. A failure is reported by the step that needs them.
  client.prepare().catch(() => {});
  await restoreTab();
  const skip = h('button', { type: 'button', class: 'skip', onclick: () => main.focus() }, 'Skip to content');
  document.getElementById('app')!.replaceChildren(
    skip,
    h('header', { class: 'masthead' }, h('a', { href: '#/', class: 'brand' }, 'Field Library'), nav, connectionPill(), connectNotice()),
    main,
    h(
      'footer',
      null,
      h('p', null, 'A reference application on BNB testnet. Its members, publications and events are invented.'),
      h('p', null, 'Powered by ', external('https://saesame.vercel.app', 'Saesame'), ' · ', link('#/technology', 'What you can verify'), ' · ', external('https://saesame.vercel.app/developers', 'Build with the SDK'))
    )
  );
  window.addEventListener('hashchange', () => render(true));
  render(false);
  resumeAfterReload();
  // Keeps countdowns honest and puts the text away when a visit slip ends.
  setInterval(() => {
    if (!store.access) return;
    if (store.access.expiresAt * 1000 <= Date.now()) endGrant();
    else store.changed();
  }, 1000);
}

void start();
