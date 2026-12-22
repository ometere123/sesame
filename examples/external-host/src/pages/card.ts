import { backup, forget, keepCard, removeKept, withdraw } from '../actions.js';
import { PUBLICATIONS } from '../catalogue.js';
import { ACTION_GATE, REGISTRY } from '../config.js';
import { store } from '../store.js';
import { button, day, explorer, h, link, live, notice, remaining, shownWhen } from '../ui.js';
import { deviceCard } from '../vault.js';
import { heading, needCard, page } from './shared.js';

/** A question that must be answered before something that cannot be undone. */
function ask(title: string, body: string, confirm: string, act: () => void): void {
  const dialog = h('dialog', { class: 'dialog', 'aria-labelledby': 'ask-title' });
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.append(
    h('h2', { id: 'ask-title' }, title),
    h('p', null, body),
    h(
      'p',
      { class: 'actions' },
      h('button', { type: 'button', class: 'button', 'data-key': 'confirm', onclick: () => (close(), act()) }, confirm),
      h('button', { type: 'button', class: 'button button--quiet', autofocus: true, onclick: close }, 'Keep it')
    )
  );
  dialog.addEventListener('cancel', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

export const receipts = () => {
  const items = [...store.receipts, ...(store.reservation?.txHash ? [{ what: 'Your place was recorded', txHash: store.reservation.txHash }] : [])];
  const unique = items.filter((r, i) => items.findIndex((o) => o.txHash === r.txHash) === i);
  return unique.length
    ? h('ul', { class: 'receipts' }, ...unique.map((r) => h('li', null, h('span', null, r.what), explorer('tx', r.txHash))))
    : h('p', { class: 'small' }, 'Nothing has been written to the chain for this card in this tab.');
};

const row = (term: string, value: Parameters<typeof h>[2]) => h('div', null, h('dt', null, term), h('dd', null, value));

function status() {
  const { member, access, reservation } = store;
  if (!member) return needCard('Your card and what it has done appear here.');
  const state = { creating: 'Being recorded on BNB testnet', ready: 'Active', withdrawing: 'Being withdrawn', withdrawn: 'Withdrawn' }[member.stage];
  const readable = access ? PUBLICATIONS.filter((p) => access.resources.some((r) => r.id === p.id)) : [];
  return h(
    'dl',
    { class: 'facts' },
    row('Membership', h('strong', { id: 'member-state' }, state)),
    row('Kind', member.practice ? `Practice card, until ${day(member.practice.expiresAt)}` : 'Card restored from a saved copy'),
    row('This device', deviceCard() ? 'Keeps a copy, locked with your passphrase' : 'Keeps it only until this tab closes'),
    row('Connection', store.tunnel === 'ready' ? 'Through Nym' : store.tunnel === 'degraded' ? 'Degraded' : 'Not connected'),
    row('Visit slip', access ? `${remaining(access.expiresAt)} left` : store.lapsed ? 'Ran out' : 'None. Unlock the shelf to get one.'),
    row('Can open now', readable.length ? readable.map((p) => p.title).join(', ') : 'Nothing until membership is proved'),
    row('Event place', reservation?.onChain ? 'Reserved and read back from the chain' : reservation ? `In progress: ${reservation.status ?? 'not sent yet'}` : 'Not reserved')
  );
}

function withdrawal() {
  const member = store.member;
  if (!member) return null;
  if (!member.practice) return h('p', { class: 'small' }, 'Only the library that issued your card can withdraw it from the membership list.');
  if (member.stage === 'withdrawn') return h('p', { class: 'small' }, 'This practice card is off the list.');
  return h(
    'p',
    { class: 'actions' },
    button(
      'withdraw',
      member.stage === 'withdrawing' ? 'Check on the withdrawal' : 'Withdraw this practice card',
      () =>
        member.stage === 'withdrawing'
          ? void withdraw()
          : ask('Withdraw this card?', 'A new membership list without it is recorded on BNB testnet. It cannot be put back.', 'Withdraw it', () => void withdraw()),
      { quiet: true, busy: store.busy('withdraw') }
    )
  );
}

export function cardPage(): HTMLElement {
  const passphrase = h('input', { id: 'backup-passphrase', type: 'password', autocomplete: 'new-password', minlength: '8' });
  return page(
    'card',
    heading('Membership', 'My card'),
    live(status),
    shownWhen(
      () => store.member !== null,
      h(
        'div',
        { class: 'split' },
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'receipts' },
          h('h2', { id: 'receipts' }, 'Receipts'),
          h('p', { class: 'small' }, 'Entries on a public ledger. They show that a member acted, not which.'),
          live(receipts),
          h('p', { class: 'small' }, 'Contracts: registry ', explorer('address', REGISTRY), ' and ticket desk ', explorer('address', ACTION_GATE), '.')
        ),
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'keep' },
          h('h2', { id: 'keep' }, 'Save my card'),
          h('p', { class: 'small' }, 'Keep it in this browser, or download it as a file to carry to another device. Either way it is encrypted with your passphrase first. It holds your secret and any reservation, so choose a passphrase nobody else knows, and do not keep it on a shared computer.'),
          h(
            'form',
            {
              class: 'form',
              onsubmit: (event: SubmitEvent) => {
                event.preventDefault();
                const here = (event.submitter as HTMLButtonElement | null)?.value === 'device';
                if (store.member) void (here ? keepCard(passphrase.value) : backup(passphrase.value));
                passphrase.value = '';
              }
            },
            h('label', { for: 'backup-passphrase' }, 'New passphrase, at least 8 characters'),
            passphrase,
            h(
              'p',
              { class: 'actions' },
              h('button', { type: 'submit', class: 'button', value: 'device' }, 'Keep on this device'),
              h('button', { type: 'submit', class: 'button button--quiet', value: 'file' }, 'Download encrypted card')
            )
          ),
          notice('backup'),
          shownWhen(() => deviceCard() !== null, h('p', { class: 'actions' }, h('button', { type: 'button', class: 'button button--quiet', onclick: removeKept }, 'Remove the copy from this device')))
        )
      )
    ),
    shownWhen(
      () => store.member !== null,
      h(
        'section',
        { class: 'panel', 'aria-labelledby': 'leaving' },
        h('h2', { id: 'leaving' }, 'Leaving'),
        live(withdrawal),
        notice('withdraw'),
        h('p', { class: 'actions' }, button('forget', 'Forget the card in this tab', () => ask('Forget this card?', deviceCard() ? 'The card is removed from this tab. A copy stays on this device until you remove it.' : 'The card is removed from this tab. Without a saved card file there is no way back.', 'Forget it', forget), { quiet: true }))
      )
    ),
    h('p', { class: 'small' }, link('#/technology', 'See what was sent, and what gets refused'))
  );
}
