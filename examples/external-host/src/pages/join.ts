import { forget, holdPass, join, openKept, removeKept, restore } from '../actions.js';
import { store } from '../store.js';
import { button, day, h, link, live, notice, shownWhen } from '../ui.js';
import { deviceCard } from '../vault.js';
import { heading, page } from './shared.js';

/** A pass as pasted: the code itself, or the whole link that carries it. */
export const passFrom = (text: string) => /(?:^|pass=)([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(text.trim())?.[1] ?? null;

function card() {
  const member = store.member;
  const busy = store.busy('join');
  if (!member) {
    return h(
      'div',
      null,
      store.pass
        ? h('p', { class: 'badge', id: 'pass-ready' }, 'Reviewer pass ready. It admits one card into capacity kept for reviewers.')
        : null,
      h('p', { class: 'actions' }, button('join', 'Get my library card', () => void join(), { busy }), store.pass ? button('no-pass', 'Use the public queue instead', () => void holdPass(null), { quiet: true, disabled: busy }) : null)
    );
  }
  if (member.stage === 'creating') {
    return h('p', { class: 'actions' }, button('join', 'Check on my card', () => void join(), { busy }));
  }
  if (member.stage === 'ready') {
    return h(
      'div',
      null,
      h('p', { class: 'stamp', id: 'card-ready' }, 'Card ready'),
      member.practice ? h('p', { class: 'small' }, `This practice card runs until ${day(member.practice.expiresAt)}. To keep it after closing this tab, save it on the My card page.`) : null,
      h('p', { class: 'actions' }, link('#/shelf', 'Go to my shelf', 'button'), link('#/card', 'My card', 'button button--quiet')),
      store.pass ? h('p', { class: 'small' }, 'You opened a reviewer link and already have a card, so the pass is unspent. To use it, forget this card first.') : null
    );
  }
  return h('div', null, h('p', null, 'The card in this tab was withdrawn.'), h('p', { class: 'actions' }, button('again', 'Start again with a new card', forget)));
}

export function joinPage(): HTMLElement {
  const passInput = h('input', { id: 'pass', type: 'password', autocomplete: 'off', spellcheck: 'false' });
  const passError = h('p', { class: 'notice notice--bad', role: 'status' });
  const file = h('input', { id: 'file', type: 'file', accept: 'application/json' });
  const passphrase = h('input', { id: 'passphrase', type: 'password', autocomplete: 'off' });
  const gate = h('input', { id: 'gate', spellcheck: 'false', autocomplete: 'off', placeholder: '0x…' });
  const keptPassphrase = h('input', { id: 'kept-passphrase', type: 'password', autocomplete: 'off' });

  return page(
    'join',
    heading('Membership', 'Get a library card', 'A practice card is yours alone: your browser makes the secret, and a membership list is created on BNB testnet with you and nineteen fictional members on it. No wallet, no testnet funds.'),
    h(
      'div',
      { class: 'split' },
      h(
        'section',
        { class: 'panel', 'aria-labelledby': 'new-card' },
        h('h2', { id: 'new-card' }, 'A new card'),
        live(card),
        notice('join'),
        h(
          'details',
          { class: 'fold' },
          h('summary', null, 'I have a reviewer pass'),
          h('p', { class: 'small' }, 'Paste the pass, or the whole link you were sent. Each pass works once.'),
          h(
            'form',
            {
              class: 'form',
              onsubmit: (event: Event) => {
                event.preventDefault();
                const pass = passFrom(passInput.value);
                passError.textContent = pass ? '' : 'That does not look like a pass.';
                passInput.value = '';
                if (pass) void holdPass(pass);
              }
            },
            h('label', { for: 'pass' }, 'Pass or link'),
            passInput,
            h('button', { type: 'submit', class: 'button button--quiet' }, 'Use this pass')
          ),
          passError
        ),
        h(
          'ol',
          { class: 'steps' },
          h('li', null, 'A tunnel is built through the Nym mixnet.'),
          h('li', null, 'Your browser makes a secret. Only its fingerprint leaves your device.'),
          h('li', null, 'The list is written to BNB testnet. This takes from twenty seconds to a few minutes.')
        )
      ),
      h(
        'section',
        { class: 'panel', 'aria-labelledby': 'old-card' },
        h('h2', { id: 'old-card' }, 'Already a member'),
        shownWhen(
          () => store.member === null && deviceCard() !== null,
          h(
            'form',
            {
              class: 'form',
              id: 'kept-card',
              onsubmit: (event: Event) => {
                event.preventDefault();
                void openKept(keptPassphrase.value);
                keptPassphrase.value = '';
              }
            },
            h('p', { class: 'badge' }, 'A card is kept on this device'),
            h('label', { for: 'kept-passphrase' }, 'Its passphrase'),
            keptPassphrase,
            h(
              'p',
              { class: 'actions' },
              h('button', { type: 'submit', class: 'button' }, 'Open my card'),
              h('button', { type: 'button', class: 'button button--quiet', onclick: removeKept }, 'Remove it from this device')
            )
          )
        ),
        h('p', { class: 'small' }, 'Open the card file you saved, with its passphrase. It is decrypted here and never uploaded.'),
        h(
          'form',
          {
            class: 'form',
            onsubmit: (event: Event) => {
              event.preventDefault();
              void restore(file.files?.[0], passphrase.value, gate.value);
              passphrase.value = '';
            }
          },
          h('label', { for: 'file' }, 'Card file'),
          file,
          h('label', { for: 'passphrase' }, 'Passphrase'),
          passphrase,
          h('details', { class: 'fold' }, h('summary', null, 'My file has no gate identifier'), h('label', { for: 'gate' }, 'Gate identifier'), gate),
          h('button', { type: 'submit', class: 'button button--quiet' }, 'Unlock my card')
        ),
        notice('restore')
      )
    )
  );
}
