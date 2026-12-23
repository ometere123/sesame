'use client';
import type { IssuerClient, TokenKind, WalletRule } from '@saesame/sdk';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { people } from '@/lib/text';
import { addressOf, signWith, watchWallets, type FoundWallet } from '@/lib/wallet';
import { CopyField, useIssuerData } from './issuer';
import { Button, ConfirmButton, ExplorerLink, Failure, Field, Notice } from './ui';

type Hex = `0x${string}`;
const KIND: Record<TokenKind, string> = { native: 'tBNB', erc20: 'A token (ERC-20)', erc721: 'A collectible (ERC-721)', erc1155: 'An item (ERC-1155)' };

/** What a wallet has to hold, in one sentence. */
export function Requirement({ rule }: { rule: WalletRule }) {
  if (rule.kind === 'native') return <>at least <strong>{rule.amount} tBNB</strong></>;
  return (
    <>
      at least <strong>{rule.amount}</strong> of the {rule.kind === 'erc20' ? 'token' : rule.kind === 'erc721' ? 'collectibles' : `item number ${rule.tokenId}`} at <ExplorerLink kind="address" value={rule.token!} />
    </>
  );
}

/** Puts the unlocked card forward with a wallet in this browser. */
export function JoinWithWallet({ gateId, rule, ready, hint, onJoined }: { gateId: Hex; rule: WalletRule; ready: boolean; hint: string; onJoined(memberUntil: number | null): Promise<void> }) {
  const { secret, withClient } = useRuntime();
  const [wallets, setWallets] = useState<FoundWallet[]>([]);
  useEffect(() => watchWallets(setWallets), []);
  const join = useTask(async (wallet: FoundWallet) => {
    if (!secret) return;
    const address = await addressOf(wallet);
    const { memberUntil } = await withClient((client) => client.joinWithWallet({ gateId, secret, address, sign: (message) => signWith(wallet, address, message) }));
    await onJoined(memberUntil);
  });
  return (
    <div className="panel stack">
      <p>This group lets in wallets that hold <Requirement rule={rule} />.</p>
      <Notice tone="warn" title="Your wallet is visible now">
        <ul className="list">
          <li>The service sees the address of your wallet and looks up what it holds. It keeps a scrambled fingerprint of it, not the address, so that each wallet brings one card.</li>
          <li>The organiser is not told your address.</li>
          <li>Your wallet’s own connections do not go through Nym. Its maker can see that you opened it here.</li>
          <li>Later visits and claims use only your card. They say nothing about the wallet.</li>
        </ul>
      </Notice>
      <p className="small muted">You sign a message. It is free, sends no transaction and moves nothing.{rule.memberDays !== null && ` The membership lasts ${rule.memberDays} days. Join again with the same wallet and card to renew it.`}</p>
      <Failure error={join.error} />
      <div className="row">
        {wallets.map((wallet) => (
          <Button key={wallet.id} variant="primary" busy={join.busy} disabled={!ready} onClick={() => void join.run(wallet)}>Sign with {wallet.name}</Button>
        ))}
        <span className="small muted">{wallets.length === 0 ? 'No wallet was found in this browser. A wallet extension or a wallet’s own browser is needed.' : hint}</span>
      </div>
    </div>
  );
}

/** The organiser says what a wallet has to hold, or that nobody can join with one. */
export function WalletRulePanel({ gateId }: { gateId: Hex }) {
  const { withIssuer } = useRuntime();
  const { data, reload, busy, view } = useIssuerData(useCallback((issuer: IssuerClient) => issuer.getWalletRule(gateId), [gateId]));
  const [kind, setKind] = useState<TokenKind>('native');
  const [token, setToken] = useState('');
  const [tokenId, setTokenId] = useState('');
  const [amount, setAmount] = useState('0.1');
  const [days, setDays] = useState(0);
  const change = useTask(async (rule: Omit<WalletRule, 'minimum'> | null) => {
    await withIssuer((i) => i.setWalletRule(gateId, rule));
    await reload();
  });
  const save = (e: FormEvent) => {
    e.preventDefault();
    void change.run({ kind, token: kind === 'native' ? null : (token.trim() as Hex), tokenId: kind === 'erc1155' ? tokenId.trim() : null, amount: amount.trim(), memberDays: days || null });
  };
  if (data && !data.available) return null;
  return (
    <>
      <h2 className="subhead">Joining with a wallet</h2>
      <div className="panel stack" data-wallet-rule={data?.rule ? data.rule.kind : 'none'}>
        {view}
        {!data && busy && <p className="muted">Asking…</p>}
        {data?.rule && (
          <>
            <p>A wallet that holds <Requirement rule={data.rule} /> can put one card on the waiting list. {data.rule.memberDays === null ? 'The membership has no end.' : `The membership lasts ${data.rule.memberDays} days.`} So far {people(data.joined)} did.</p>
            <CopyField label="Link to share" value={`${window.location.origin}/join#gate=${gateId}`} />
            <p className="small muted">You still let people in with Publish. You see that a card came with a wallet, not which wallet.</p>
            <div className="row"><ConfirmButton label="Stop joining with a wallet" variant="danger" busy={change.busy} consequence="Nobody else can join with a wallet. Those who did stay." onConfirm={() => void change.run(null)} /></div>
          </>
        )}
        {data && !data.rule && (
          <form className="stack" onSubmit={save}>
            <p className="small">People can join without an invitation if their wallet holds something on BNB testnet. Each wallet brings one card.</p>
            <p className="small muted">What a wallet holds is checked when it joins and when it renews, not in between. Somebody can move the same tokens to another wallet and bring a second card, so do not rely on this where one place per person matters.</p>
            <div className="row row--fields">
              <Field label="It has to hold"><select value={kind} onChange={(e) => { setKind(e.target.value as TokenKind); setAmount(e.target.value === 'native' ? '0.1' : '1'); }}>{Object.entries(KIND).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
              <Field label="At least"><input value={amount} required inputMode="decimal" pattern="(0|[1-9][0-9]*)([.][0-9]+)?" onChange={(e) => setAmount(e.target.value)} /></Field>
              {kind === 'erc1155' && <Field label="Item number"><input value={tokenId} required inputMode="numeric" pattern="0|[1-9][0-9]*" onChange={(e) => setTokenId(e.target.value)} /></Field>}
              <Field label="Membership lasts"><select value={days} onChange={(e) => setDays(Number(e.target.value))}>{[[0, 'No end'], [30, '30 days'], [90, '90 days'], [365, '1 year']].map(([n, label]) => <option key={n} value={n}>{label}</option>)}</select></Field>
            </div>
            {kind !== 'native' && <Field label="Address of the token on BNB testnet"><input className="input--mono" value={token} required pattern="0x[0-9a-fA-F]{40}" autoComplete="off" spellCheck={false} onChange={(e) => setToken(e.target.value)} /></Field>}
            <div className="row"><Button type="submit" small variant="primary" busy={change.busy}>Allow joining with a wallet</Button></div>
          </form>
        )}
        <Failure error={change.error} />
      </div>
    </>
  );
}
