/** For the reader who wants to check the claims: refusals you can run, and what was sent. */
import { disconnect, tryAsStranger, tryDirect } from '../actions.js';
import { ACTION_GATE, API, REGISTRY, RPC } from '../config.js';
import { store } from '../store.js';
import { button, explorer, external, h, link, live, notice } from '../ui.js';
import { receipts } from './card.js';
import { heading, page } from './shared.js';

function test(title: string, claim: string, task: string, control: () => ReturnType<typeof button> | HTMLElement) {
  return h('li', { class: 'test' }, h('div', null, h('h3', null, title), h('p', null, claim)), h('div', null, live(control), notice(task)));
}

const ready = () => store.member?.stage === 'ready';
const needs = () => h('p', { class: 'small' }, 'Needs a card: ', link('#/join', 'get one'), '.');

export function technologyPage(): HTMLElement {
  return page(
    'technology-page',
    heading('Under the floorboards', 'What you can verify yourself', 'Every button here does the real thing against the live service. A refusal is the result to look for.'),
    h(
      'section',
      { 'aria-labelledby': 'refusals' },
      h('h2', { id: 'refusals' }, 'Refusals'),
      h(
        'ul',
        { class: 'tests' },
        test('A stranger', 'A secret that was never admitted can build no proof, and the desk turns away a request with no visit slip.', 'stranger', () =>
          ready() ? button('stranger', 'Try to get in as a stranger', () => void tryAsStranger(), { quiet: true, busy: store.busy('stranger') }) : needs()
        ),
        test('A second place', 'The contract accepts one code per card per event.', 'again', () =>
          h('p', { class: 'small' }, store.reservation?.onChain ? 'You hold a place: ' : 'First ', link('#/events', store.reservation?.onChain ? 'try to take another' : 'reserve a place'), '.')
        ),
        test('A withdrawn card', 'A new list is recorded on chain; the old slip and new proofs both stop working.', 'withdraw', () =>
          h('p', { class: 'small' }, 'Withdraw your practice card from ', link('#/card', 'My card'), '.')
        ),
        test('Around the mixnet', 'The page’s security policy forbids a direct connection to the service or the desk, so the browser itself refuses it.', 'direct', () =>
          button('direct', 'Try a direct request', () => void tryDirect(), { quiet: true, busy: store.busy('direct') })
        ),
        test('Without the mixnet', 'With the tunnel closed, protected requests fail. Nothing is retried another way.', 'disconnect', () =>
          button('disconnect', 'Disconnect and try to read', () => void disconnect(), { quiet: true, busy: store.busy('disconnect'), disabled: store.tunnel !== 'ready' && store.tunnel !== 'degraded' })
        )
      )
    ),
    h(
      'section',
      { 'aria-labelledby': 'who', class: 'columns' },
      h('h2', { id: 'who', class: 'columns__title' }, 'Who does what'),
      h('div', null, h('h3', null, 'Semaphore'), h('p', null, 'A zero-knowledge proof, made on your device, that you hold one of the secrets on the list. It does not say which.')),
      h('div', null, h('h3', null, 'Nym'), h('p', null, 'A mixnet that carries protected requests so the service and the chain endpoint do not see your address.')),
      h('div', null, h('h3', null, 'BNB Smart Chain testnet'), h('p', null, 'Holds the current list’s fingerprint, so nobody can slip a reader a private version, and refuses a second use of a place. Registry ', explorer('address', REGISTRY), ', actions ', explorer('address', ACTION_GATE), '.')),
      h('div', null, h('h3', null, 'This library'), h('p', null, 'Chooses what members may read and checks visit slips on its own server. It never holds your secret.'))
    ),
    h(
      'section',
      { 'aria-labelledby': 'private' },
      h('h2', { id: 'private' }, 'What is hidden and what is not'),
      h(
        'div',
        { class: 'split' },
        h('div', null, h('h3', null, 'Through the mixnet'), h('ul', null, h('li', null, `The gate service at ${new URL(API).host}`), h('li', null, `Chain reads at ${new URL(RPC).host}`), h('li', null, 'This library’s desk'))),
        h('div', null, h('h3', null, 'Not through it'), h('ul', null, h('li', null, 'Loading this page and its files from the host, which sees your address'), h('li', null, 'Joining the mixnet: the Nym directory and your entry gateway see your address'), h('li', null, 'Following an explorer link')))
      )
    ),
    h(
      'section',
      { 'aria-labelledby': 'sent' },
      h('h2', { id: 'sent' }, 'What was sent in this tab'),
      h('p', { class: 'small' }, 'Steps and timings only. No secrets, proofs or slips are recorded.'),
      live(() => (store.log.length ? h('ol', { class: 'log', id: 'log' }, ...store.log.map((l) => h('li', null, l))) : h('p', { class: 'small' }, 'Nothing yet.'))),
      h('h3', null, 'Transactions'),
      live(receipts)
    ),
    h(
      'section',
      { 'aria-labelledby': 'build' },
      h('h2', { id: 'build' }, 'For developers'),
      h('p', null, 'This library is a first-party reference application for Saesame, built on the published package.'),
      h('pre', null, h('code', null, "npm install @saesame/sdk\n\nconst access = await client.proveAccess({ gateId, secret });\nconst page = await client.fetchResource(access, 'tide-line');")),
      h(
        'p',
        { class: 'actions' },
        external('https://saesame.vercel.app/developers', 'Developer documentation', 'button button--quiet'),
        external('https://www.npmjs.com/package/@saesame/sdk', '@saesame/sdk on npm', 'button button--quiet'),
        external('https://saesame.vercel.app/evidence', 'Evidence', 'button button--quiet'),
        external('https://github.com/ometere123/sesame/tree/main/examples/external-host', 'Source of this library', 'button button--quiet')
      )
    )
  );
}
