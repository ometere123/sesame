import { cover, PUBLICATIONS } from '../catalogue.js';
import { store } from '../store.js';
import { external, h, link, live, pictureLink } from '../ui.js';
import { page } from './shared.js';

export function home(): HTMLElement {
  return page(
    'home',
    h(
      'section',
      { class: 'hero' },
      h(
        'div',
        { class: 'hero__text' },
        h('p', { class: 'kicker' }, 'A members’ library'),
        h('h1', { tabindex: '-1' }, 'It knows you belong. It never asks who you are.'),
        h('p', { class: 'lede' }, 'Short writing on hedges, tides and walking after dark, for members only. No account, no wallet, no name.'),
        h(
          'p',
          { class: 'actions' },
          live(() => (store.member ? link('#/shelf', 'Go to my shelf', 'button') : link('#/join', 'Get a library card', 'button')), 'span'),
          link('#/shelf', 'Browse the shelf', 'button button--quiet')
        )
      ),
      h('div', { class: 'hero__covers', 'aria-hidden': 'true' }, ...PUBLICATIONS.slice(1).map(cover))
    ),
    h(
      'section',
      { 'aria-labelledby': 'on-the-shelf' },
      h('h2', { id: 'on-the-shelf' }, 'On the shelf'),
      h(
        'ul',
        { class: 'shelf' },
        ...PUBLICATIONS.map((p) => h('li', null, pictureLink(`#/read/${p.id}`, cover(p), 'shelf__cover'), h('div', null, h('p', { class: 'kicker' }, p.category), h('h3', null, link(`#/read/${p.id}`, p.title)), h('p', null, p.blurb))))
      )
    ),
    h(
      'section',
      { 'aria-labelledby': 'how', class: 'columns columns--three' },
      h('h2', { id: 'how', class: 'columns__title' }, 'How the door works'),
      h('div', null, h('h3', null, 'Your card stays with you'), h('p', null, 'It is a secret made in your browser. To get in, your device shows that it holds one of the cards on the list, without saying which.')),
      h('div', null, h('h3', null, 'The road there is hidden'), h('p', null, 'Every protected request travels through the Nym mixnet, so the library does not see your address. If the mixnet is not there, nothing is sent.')),
      h('div', null, h('h3', null, 'The list is public, the reader is not'), h('p', null, 'BNB Smart Chain testnet holds the current membership list and records each reserved place once, with no name attached.'))
    ),
    h(
      'section',
      { class: 'band', 'aria-labelledby': 'next-event' },
      h('div', null, h('p', { class: 'kicker' }, 'Demonstration event'), h('h2', { id: 'next-event' }, 'An evening in the margins'), h('p', null, 'One place per card, checked by a contract. The event is invented; the reservation on testnet is real.')),
      link('#/events', 'See the reservation', 'button')
    ),
    h(
      'p',
      { class: 'powered' },
      'Membership checks by ',
      external('https://saesame.vercel.app', 'Saesame'),
      ', built with ',
      external('https://www.npmjs.com/package/@saesame/sdk', '@saesame/sdk'),
      '. ',
      link('#/technology', 'What you can verify yourself')
    )
  );
}
