// Joining with a BNB wallet on the real Worker and a local chain with real tokens.
import { getAddress, parseEther, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { walletMessage } from '../../packages/types/src/index.ts';
import { holdings } from './support/holdings.ts';
import { card, code, group, people } from './support/people.ts';
import { convertV4MiniflareOptions } from 'miniflare';
import { APP, CONSUMER, startStack, type Stack } from './support/stack.ts';

let stack: Stack;
let organiser: Awaited<ReturnType<ReturnType<typeof people>['organiser']>>;
let member: Awaited<ReturnType<ReturnType<typeof people>['member']>>;
let tokens: Awaited<ReturnType<typeof holdings>>;
let gateId: Hex;

const NATIVE = { kind: 'native', token: null, tokenId: null, amount: '0.5', memberDays: null } as const;
const all = async <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => (await (await stack.db()).prepare(sql).bind(...params).all<T>()).results;
const run = async (sql: string, ...params: unknown[]) => (await stack.db()).prepare(sql).bind(...params).run();
const person = () => {
  const account = privateKeyToAccount(generatePrivateKey());
  return { ...card(), account, address: account.address, sign: (message: string) => account.signMessage({ message }) };
};
type Person = ReturnType<typeof person>;
const rich = async (wei = parseEther('1')) => {
  const p = person();
  await tokens.fund(p.address, wei);
  return p;
};
const join = (p: { secret: Uint8Array; address: Address; sign: Person['sign'] }, gate = gateId) => member.joinWithWallet({ gateId: gate, secret: p.secret, address: p.address, sign: p.sign });
const newGroup = async (name: string, rule: Parameters<typeof organiser.setWalletRule>[1]) => {
  const id = (await organiser.createGate(group(name))).gateId;
  await stack.drain();
  await organiser.setWalletRule(id, rule);
  return id;
};
/** The two requests by hand, to send what the SDK never would. */
const ask = async (p: Person, gate = gateId, audience = APP) => (await stack.call<{ nonce: string; expiresAt: number }>('POST', '/v1/wallet/challenges', { body: { gateId: gate, commitment: p.commitment, audience } })).data;
const send = async (body: Record<string, unknown>) => {
  const answer = await stack.call('POST', '/v1/wallet/enrollments', { body });
  return answer.code ?? 'ok';
};
const signed = async (p: Person, gate = gateId, audience = APP) => {
  const { nonce, expiresAt } = await ask(p, gate, audience);
  const message = { audience, address: p.address, gateId: gate, commitment: p.commitment, nonce, expiresAt };
  return { message, body: { gateId: gate, commitment: p.commitment, audience, address: p.address, nonce, signature: await p.sign(walletMessage(message)) } };
};

beforeAll(async () => {
  stack = await startStack(8964, { bindings: { WALLET_JOINING: 'on' } });
  const who = people(stack);
  organiser = await who.organiser();
  member = await who.member();
  tokens = await holdings(stack.chain);
  gateId = await newGroup('harbour', NATIVE);
  await tokens.settle();
});
afterAll(async () => {
  await stack?.stop();
});

describe('the rule', () => {
  it('is shown to members, and only groups that have one can be joined with a wallet', async () => {
    expect((await member.readGate(gateId)).wallet).toEqual({ ...NATIVE, minimum: parseEther('0.5').toString() });
    const closed = (await organiser.createGate(group('by-invitation'))).gateId;
    await stack.drain();
    expect((await member.readGate(closed)).wallet).toBeNull();
    expect(await code(join(await rich(), closed))).toBe('NOT_FOUND');
  });

  it('has to name a token that exists and is of that kind', async () => {
    const set = (rule: Record<string, unknown>) => code(organiser.setWalletRule(gateId, { ...NATIVE, ...rule } as never));
    const nothing = '0x00000000000000000000000000000000000000aa';
    expect(await set({ kind: 'erc20', token: nothing })).toBe('TOKEN_INVALID');
    expect(await set({ kind: 'erc20', token: tokens.collectible.address })).toBe('TOKEN_INVALID');
    expect(await set({ kind: 'erc721', token: tokens.coin.address, amount: '1' })).toBe('TOKEN_INVALID');
    expect(await set({ kind: 'erc1155', token: tokens.collectible.address, tokenId: '1', amount: '1' })).toBe('TOKEN_INVALID');
    expect(await set({ kind: 'erc20', token: tokens.coin.address, amount: '1.0000001' })).toBe('INVALID_REQUEST');
    expect(await set({ kind: 'erc721', token: tokens.collectible.address, amount: '1.5' })).toBe('INVALID_REQUEST');
    for (const wrong of [{ amount: '0' }, { amount: '-1' }, { token: tokens.coin.address }, { kind: 'erc20' }, { kind: 'erc721', token: tokens.collectible.address, tokenId: '1' }]) expect(await set(wrong)).toBe('INVALID_REQUEST');
    // None of them replaced the rule that was there.
    expect((await organiser.getWalletRule(gateId)).rule).toMatchObject(NATIVE);
  });
});

describe('joining', () => {
  it('puts the card of an eligible wallet on the waiting list, and lets it in only when published', async () => {
    const ada = await rich();
    await tokens.settle();
    expect(await join(ada)).toEqual({ gateId, status: 'awaiting-issuer-publication', memberUntil: null });
    expect((await organiser.listMembers(gateId)).members).toEqual([{ commitment: ada.commitment, inviteId: null, byWallet: true, memberUntil: null, state: 'waiting' }]);
    expect(await code(member.proveAccess({ gateId, secret: ada.secret }))).toBe('REVOKED');
    await organiser.publish(gateId);
    await stack.drain();
    expect((await member.fetchResource(await member.proveAccess({ gateId, secret: ada.secret }), 'note')).body).toBe('Only members read this.');
    // The same again, for example after a lost answer.
    expect(await join(ada)).toMatchObject({ memberUntil: null });
    expect((await organiser.getWalletRule(gateId)).joined).toBe(1);
  });

  it('refuses a wallet that holds too little at a finalized block', async () => {
    const poor = await rich(parseEther('0.5') - 1n);
    await tokens.settle();
    expect(await code(join(poor))).toBe('WALLET_NOT_ELIGIBLE');
    // Enough now, but not finalized yet.
    const late = person();
    const hash = await stack.chain.wallet.sendTransaction({ to: late.address, value: parseEther('0.5') });
    await stack.chain.publicClient.waitForTransactionReceipt({ hash });
    expect(await code(join(late))).toBe('WALLET_NOT_ELIGIBLE');
    await tokens.settle();
    expect(await code(join(late))).toBe('ok');
  });

  it('works for each kind of token', async () => {
    const cases = [
      ['coin', { kind: 'erc20', token: tokens.coin.address, tokenId: null, amount: '2.5', memberDays: null }, (to: Address) => tokens.coin.mint(to, 2_500_000n), (to: Address) => tokens.coin.mint(to, 2_499_999n)],
      ['collectible', { kind: 'erc721', token: tokens.collectible.address, tokenId: null, amount: '2', memberDays: null }, async (to: Address) => { await tokens.collectible.mint(to, 1n); await tokens.collectible.mint(to, 2n); }, (to: Address) => tokens.collectible.mint(to, 3n)],
      ['items', { kind: 'erc1155', token: tokens.items.address, tokenId: '7', amount: '3', memberDays: null }, (to: Address) => tokens.items.mint(to, 7n, 3n), (to: Address) => tokens.items.mint(to, 8n, 3n)]
    ] as const;
    for (const [name, rule, enough, tooLittle] of cases) {
      const gate = await newGroup(`with-${name}`, rule);
      const [yes, no] = [person(), person()];
      await enough(yes.address);
      await tooLittle(no.address);
      await tokens.settle();
      expect((await organiser.getWalletRule(gate)).rule).toMatchObject({ ...rule, token: getAddress(rule.token) });
      expect([name, await code(join(yes, gate)), await code(join(no, gate))]).toEqual([name, 'ok', 'WALLET_NOT_ELIGIBLE']);
    }
  });

  it('accepts a contract wallet whose owner signs, and nobody else for it', async () => {
    const owner = person();
    const address = await tokens.contractWallet(owner.address);
    await tokens.fund(address, parseEther('1'));
    await tokens.settle();
    const thief = person();
    expect(await code(join({ ...thief, address }))).toBe('SIGNATURE_INVALID');
    expect(await code(join({ ...owner, address }))).toBe('ok');
    // A contract that is no wallet cannot sign.
    expect(await code(join({ ...thief, address: tokens.coin.address }))).toBe('SIGNATURE_INVALID');
  });
});

describe('the message', () => {
  it('says what is signed in words, with the group, card, chain and end', async () => {
    const p = person();
    const { message } = await signed(p);
    const text = walletMessage(message);
    expect(text).toContain('app.saesame.test wants you to sign in with your Ethereum account:');
    for (const part of [p.address, `urn:saesame:group:${gateId}`, `urn:saesame:card:${p.commitment}`, 'Chain ID: 97', `Expiration Time: ${new Date(message.expiresAt * 1000).toISOString()}`, 'The service sees this wallet now']) expect(text).toContain(part);
  });

  it('works once', async () => {
    const p = await rich();
    await tokens.settle();
    const { body } = await signed(p);
    expect(await send(body)).toBe('ok');
    expect(await send(body)).toBe('INVALID_CHALLENGE');
  });

  it('cannot be used for another card, group, web site or wallet, or after its time', async () => {
    const p = await rich();
    await tokens.settle();
    const other = await newGroup('other-harbour', NATIVE);
    const { body } = await signed(p);
    const thief = person();
    expect(await send({ ...body, commitment: thief.commitment })).toBe('INVALID_CHALLENGE');
    expect(await send({ ...body, gateId: other })).toBe('INVALID_CHALLENGE');
    expect(await send({ ...body, audience: CONSUMER })).toBe('INVALID_CHALLENGE');
    expect(await send({ ...body, nonce: 'ab'.repeat(32) })).toBe('INVALID_CHALLENGE');
    expect(await send({ ...body, address: thief.address })).toBe('SIGNATURE_INVALID');
    // The thief asks for a message of their own and sends the signature made for this one.
    expect(await send({ ...body, commitment: thief.commitment, nonce: (await ask(thief)).nonce })).toBe('SIGNATURE_INVALID');
    await run('UPDATE wallet_challenges SET expires_at = ?1', Math.floor(Date.now() / 1000) - 1);
    expect(await send(body)).toBe('INVALID_CHALLENGE');
    expect((await stack.call('POST', '/v1/wallet/challenges', { body: { gateId, commitment: p.commitment, audience: 'https://elsewhere.test' } })).code).toBe('FORBIDDEN');
  });

  it('allows three tries, then a new one is needed', async () => {
    const p = await rich();
    await tokens.settle();
    const { body } = await signed(p);
    const wrong = { ...body, signature: `0x${'11'.repeat(65)}` };
    for (let i = 0; i < 3; i++) expect(await send(wrong)).toBe('SIGNATURE_INVALID');
    expect(await send(body)).toBe('INVALID_CHALLENGE');
  });

  it('stops counting when the organiser changes or removes the rule', async () => {
    const p = await rich();
    await tokens.settle();
    const { body } = await signed(p);
    await organiser.setWalletRule(gateId, { ...NATIVE, amount: '0.6' });
    expect(await send(body)).toBe('INVALID_CHALLENGE');
    const again = await signed(p);
    await organiser.setWalletRule(gateId, null);
    expect(await send(again.body)).toBe('INVALID_CHALLENGE');
    expect((await member.readGate(gateId)).wallet).toBeNull();
    await organiser.setWalletRule(gateId, NATIVE);
    expect(await code(join(p))).toBe('ok');
  });
});

describe('one card per wallet and group', () => {
  it('refuses a second card, also when both come at once, and allows another group', async () => {
    const p = await rich();
    const both = await rich();
    await tokens.settle();
    await join(p);
    expect(await code(join({ ...p, secret: card().secret }))).toBe('WALLET_USED');
    const raced = await Promise.all([0, 1, 2].map(() => code(join({ ...both, secret: card().secret }))));
    expect(raced.sort()).toEqual(['WALLET_USED', 'WALLET_USED', 'ok']);
    const second = await newGroup('second-harbour', NATIVE);
    expect(await code(join(p, second))).toBe('ok');
  });

  it('keeps no address anywhere, and a different hash in each group', async () => {
    const p = await rich();
    await tokens.settle();
    const third = await newGroup('third-harbour', NATIVE);
    await join(p);
    await join(p, third);
    const tables = (await all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'")).map((t) => t.name);
    const everything = JSON.stringify(await Promise.all(tables.map((t) => all(`SELECT * FROM ${t}`)))).toLowerCase();
    expect(everything).not.toContain(p.address.toLowerCase());
    expect(everything).not.toContain(p.address.slice(2).toLowerCase());
    const hashes = (await all<{ wallet_hash: string }>('SELECT wallet_hash FROM wallet_cards')).map((r) => r.wallet_hash);
    expect(new Set(hashes).size).toBe(hashes.length);
    expect((await all<{ detail: string }>("SELECT detail FROM audit_log WHERE action = 'wallet.rule'")).every((r) => ['native', 'erc20', 'erc721', 'erc1155', 'none'].includes(r.detail))).toBe(true);
  });

  it('renews a membership that ends with the same card, and never brings back a removed one', async () => {
    const gate = await newGroup('monthly', { ...NATIVE, memberDays: 30 });
    const p = await rich();
    const removed = await rich();
    await tokens.settle();
    const { memberUntil } = await join(p, gate);
    expect(memberUntil).toBeGreaterThan(Date.now() / 1000 + 29 * 86_400);
    await join(removed, gate);
    await organiser.publish(gate);
    await stack.drain();
    await run('UPDATE issuer_members SET expires_at = ?2 WHERE commitment = ?1', p.commitment, Math.floor(Date.now() / 1000) - 60);
    await stack.runJob('cleanup');
    await stack.drain();
    await organiser.revoke(gate, [removed.commitment]);
    await stack.drain();
    expect((await organiser.listMembers(gate)).members.map((m) => m.state)).toEqual(['expired', 'removed']);
    expect(await code(join(removed, gate))).toBe('REVOKED');
    // No longer enough in the wallet: no renewal.
    await tokens.fund(p.address, 0n);
    await tokens.settle();
    expect(await code(join(p, gate))).toBe('WALLET_NOT_ELIGIBLE');
    await tokens.fund(p.address, parseEther('1'));
    await tokens.settle();
    expect(await join(p, gate)).toEqual({ gateId: gate, status: 'awaiting-issuer-publication', memberUntil });
    expect((await organiser.listMembers(gate)).members.map((m) => m.state)).toEqual(['waiting', 'removed']);
    await organiser.publish(gate);
    await stack.drain();
    expect(await code(member.proveAccess({ gateId: gate, secret: p.secret }))).toBe('ok');
  });
});

describe('when something is down', () => {
  it('lets nobody in while the chain cannot be read, and the message stays good', async () => {
    const p = await rich();
    await tokens.settle();
    const { body } = await signed(p);
    stack.rpcProxy.failing.add('eth_getBalance');
    expect(await send(body)).toBe('CHAIN_UNAVAILABLE');
    stack.rpcProxy.failing.clear();
    expect(await send(body)).toBe('ok');
  });

  it('asks for work when many messages are requested', async () => {
    const p = person();
    const codes = await Promise.all(Array.from({ length: 65 }, () => stack.call('POST', '/v1/wallet/challenges', { body: { gateId, commitment: p.commitment, audience: APP } }).then((r) => r.code)));
    expect(codes).toContain('ADMISSION_REQUIRED');
    // The SDK does the work by itself.
    const q = await rich();
    await tokens.settle();
    expect(await code(join(q))).toBe('ok');
  });

  it('forgets messages nobody signed', async () => {
    await run('UPDATE wallet_challenges SET expires_at = 1');
    await stack.runJob('cleanup');
    expect(await all('SELECT * FROM wallet_challenges')).toEqual([]);
  });
});

describe('the switch', () => {
  it('stops joining with a wallet and brings the rule back unchanged', async () => {
    const before = await member.readGate(gateId);
    expect(before.wallet).not.toBeNull();
    const switched = (value: string) => stack.mf.setOptions(convertV4MiniflareOptions({ ...stack.options, bindings: { ...stack.options.bindings, WALLET_JOINING: value } }));
    await switched('off');
    expect((await member.readGate(gateId)).wallet).toBeNull();
    expect((await stack.call('POST', '/v1/wallet/challenges', { body: { gateId, commitment: person().commitment, audience: APP } })).code).toBe('NOT_FOUND');
    expect(await organiser.getWalletRule(gateId)).toMatchObject({ available: false, rule: null });
    await expect(organiser.setWalletRule(gateId, { kind: 'native', token: null, tokenId: null, amount: '1', memberDays: null })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await switched('on');
    expect((await member.readGate(gateId)).wallet).toEqual(before.wallet);
  });
});
