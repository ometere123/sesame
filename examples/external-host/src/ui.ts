/** Small DOM helpers. Text is always set as text: nothing from the network is ever parsed as markup. */
import { store } from './store.js';

export type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown> | null;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on') && typeof value === 'function') node.addEventListener(name.slice(2), value as EventListener);
    else node.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(typeof child === 'number' ? String(child) : child);
  return node;
}

/**
 * A region that redraws itself when the application's state changes. It is replaced only when what
 * it would show is different, so focus and reading position survive unrelated updates. Keyboard
 * focus inside it is carried over to the element with the same data-key.
 */
export function live(draw: () => Child, tag: 'div' | 'span' = 'div', className = ''): HTMLElement {
  const host = h(tag, { class: className || undefined });
  const update = () => {
    const next = h(tag, null, draw());
    if (next.innerHTML === host.innerHTML) return;
    const held = host.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
    host.replaceChildren(...next.childNodes);
    if (held) host.querySelector<HTMLElement>(`[data-key="${held}"]`)?.focus();
  };
  update();
  store.watch(host, update);
  return host;
}

/** Shows or hides an element built once, so that what was typed in it is not lost to a redraw. */
export function shownWhen(condition: () => boolean, node: HTMLElement): HTMLElement {
  const update = () => void (node.hidden = !condition());
  update();
  store.watch(node, update);
  return node;
}

export const button = (key: string, label: string, onClick: () => void, options: { busy?: boolean; disabled?: boolean; quiet?: boolean } = {}) =>
  h(
    'button',
    { type: 'button', class: options.quiet ? 'button button--quiet' : 'button', 'data-key': key, disabled: options.busy || options.disabled, 'aria-busy': options.busy ? 'true' : undefined, onclick: onClick },
    label
  );

export const link = (href: string, label: Child, className = '') => h('a', { href, class: className || undefined }, label);
/** A picture that repeats a named link beside it: for the pointer, not for keys or screen readers. */
export const pictureLink = (href: string, picture: Child, className = '') => h('a', { href, class: className || undefined, tabindex: '-1', 'aria-hidden': 'true' }, picture);
export const external = (href: string, label: Child, className = '') => h('a', { href, class: className || undefined, rel: 'noreferrer noopener', target: '_blank' }, label);

export const explorer = (kind: 'tx' | 'address', value: string) =>
  external(`https://testnet.bscscan.com/${kind}/${value}`, `${value.slice(0, 8)}…${value.slice(-6)}`, 'hash');

/** The message of one task: working, done or refused. */
export function notice(task: string): HTMLElement {
  return live(() => {
    const state = store.tasks[task];
    return state?.message ? h('p', { class: `notice notice--${state.tone}`, id: `notice-${task}` }, state.message) : null;
  });
}

export const clock = (unixSeconds: number) => new Date(unixSeconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const day = (unixSeconds: number) => new Date(unixSeconds * 1000).toLocaleDateString([], { day: 'numeric', month: 'long' });
export function remaining(unixSeconds: number): string {
  const left = Math.max(0, Math.round(unixSeconds - Date.now() / 1000));
  return left >= 3600 ? `${Math.floor(left / 3600)} h ${Math.floor((left % 3600) / 60)} min` : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}
