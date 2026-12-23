/** Pieces used by more than one page. */
import { connect } from '../actions.js';
import { reloadNow } from '../reconnect.js';
import { store } from '../store.js';
import { button, h, link, live } from '../ui.js';

export const page = (className: string, ...children: Parameters<typeof h>[2][]) => h('div', { class: `page ${className}` }, ...children);

export const heading = (kicker: string, title: string, lede?: string) =>
  h('header', { class: 'heading' }, h('p', { class: 'kicker' }, kicker), h('h1', { tabindex: '-1' }, title), lede ? h('p', { class: 'lede' }, lede) : null);

/** Shown where a page needs a card and there is none. */
export const needCard = (why: string) =>
  h(
    'div',
    { class: 'panel panel--locked' },
    h('h2', null, 'You need a library card'),
    h('p', null, why),
    h('p', { class: 'actions' }, link('#/join', 'Get a card', 'button'), link('#/join', 'Restore one I have', 'button button--quiet'))
  );

export const withdrawnPanel = () =>
  h(
    'div',
    { class: 'panel panel--locked' },
    h('h2', null, 'This card was withdrawn'),
    h('p', null, 'It is no longer on the membership list recorded on BNB testnet, so it cannot prove membership, read or reserve.'),
    h('p', { class: 'actions' }, link('#/card', 'See my card', 'button button--quiet'))
  );

/** The connection, in the header: what it is now and the one thing to do about it. */
export function connectionPill(): HTMLElement {
  return live(() => {
    const busy = store.busy('connect') || store.tunnel === 'connecting';
    const [label, tone] = busy
      ? ['Connecting…', 'wait']
      : ({ idle: ['Not connected', ''], ready: ['Connected through Nym', 'ok'], degraded: ['Connection degraded', 'bad'], failed: ['Connection lost', 'bad'], closed: ['Disconnected', 'bad'], connecting: ['Connecting…', 'wait'] } as const)[store.tunnel];
    const action =
      store.tunnel === 'failed' || store.tunnel === 'closed'
        ? button('reload', 'Reload to reconnect', reloadNow, { quiet: true })
        : store.tunnel === 'ready'
          ? null
          : button('connect', store.tunnel === 'degraded' ? 'Check' : 'Connect', () => void connect(), { quiet: true, busy });
    return h('div', { class: 'connection' }, h('span', { class: `dot dot--${tone}`, 'aria-hidden': 'true' }), h('span', { role: 'status', id: 'tunnel' }, label), action);
  }, 'div', 'connection-host');
}

/** Under the header while connecting or after a failure; success is what the header's light says. */
export const connectNotice = () =>
  live(() => {
    const state = store.tasks.connect;
    return state && state.tone !== 'ok' && state.message ? h('p', { class: `notice notice--${state.tone}`, id: 'notice-connect' }, state.message) : null;
  }, 'div', 'masthead__notice');
