// A question that every member of one group answers once: sealed in the claim, opened after closing.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Hex } from 'viem';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actionGateAbi } from '@saesame/contracts';
import { recount, voteTicket, type Claim, type SaesameClient } from '../../packages/sdk/src/index.ts';
import { card, code, group, people } from './support/people.ts';
import { startStack, type Stack } from './support/stack.ts';

const OPTIONS = ['Later opening', 'More seats', 'Neither'];
const cards = Array.from({ length: 4 }, card);
const newcomer = card();
let stack: Stack;
let who: ReturnType<typeof people>;
let member: SaesameClient;
let gateId: Hex;
let actionId: Hex;
let closesAt: number;

const soon = () => Math.floor(Date.now() / 1000);
const question = (more = {}) => ({ name: 'reading-room', title: 'What should change?', deadline: soon() + 86_400, capacity: 20, choices: OPTIONS, ...more });
const prepare = (who: { secret: Uint8Array }, choice: number) => member.prepareClaim({ gateId, actionId, secret: who.secret, choice });
const cast = async (who: { secret: Uint8Array }, choice: number) => member.submitClaim(await prepare(who, choice));
/** The same request with something changed on the way. */
const tampered = (claim: Claim, vote: Claim['vote']) => code(member.submitClaim(vote ? { ...claim, vote } : (({ vote: _, ...rest }) => rest)(claim)));

beforeAll(async () => {
  stack = await startStack(8969);
  who = people(stack);
  member = await who.member();
  const owner = await who.organiser();
  const seat = { name: 'seat', title: 'Seat', deadline: soon() + 86_400, capacity: 5 };
  closesAt = soon() + 45;
  gateId = (await owner.createGate(group('vote', { members: cards.map((c) => c.commitment), actions: [question({ deadline: closesAt }), seat] }))).gateId;
  await stack.drain();
  actionId = (await member.getPolicy(gateId)).actions[0]!.id;
});
afterAll(async () => {
  await stack?.stop();
});

describe('a question', () => {
  it('has two to eight different options, and a vote for everyone who is in from the start', async () => {
    const owner = await who.organiser();
    const members = cards.map((c) => c.commitment);
    for (const bad of [{ choices: ['Only one'] }, { choices: ['Same', 'Same'] }, { choices: ['', 'Yes'] }, { choices: Array.from({ length: 9 }, (_, i) => `${i}`) }, { capacity: 1025 }, { capacity: 3 }]) {
      expect(await code(owner.createGate(group('bad-vote', { members, actions: [question(bad)] })))).toBe('INVALID_REQUEST');
    }
  });

  it('is in the policy that the chain holds the hash of, and needs one of its answers', async () => {
    const { actions } = await member.getPolicy(gateId);
    expect(actions.map((a) => a.choices)).toEqual([OPTIONS, undefined]);
    for (const choice of [undefined, -1, 3, 0.5]) expect(await code(prepare(cards[0]!, choice as number))).toBe('INVALID_REQUEST');
    expect(await code(member.prepareClaim({ gateId, actionId: actions[1]!.id, secret: cards[0]!.secret, choice: 0 }))).toBe('INVALID_REQUEST');
  });
});

describe('while it is open', () => {
  let first: Claim;

  it('relays nothing whose opening is missing, invalid or not what the ticket seals', async () => {
    first = await prepare(cards[0]!, 1);
    expect(voteTicket({ gateId, actionId, ...first.vote! })).toEqual({ ticketSecret: first.ticketSecret, ticketCommitment: first.ticketCommitment });
    expect(await tampered(first, undefined)).toBe('INVALID_REQUEST');
    expect(await tampered(first, { ...first.vote!, choice: 2 })).toBe('INVALID_REQUEST');
    expect(await tampered(first, { ...first.vote!, choice: 3 })).toBe('INVALID_REQUEST');
    expect(await tampered(first, { ...first.vote!, salt: `0x${'11'.repeat(32)}` })).toBe('INVALID_REQUEST');
    // A ticket that really seals an option that does not exist.
    const salt = first.vote!.salt;
    const { ticketCommitment, ticketSecret } = voteTicket({ gateId, actionId, choice: 5, salt });
    expect(await tampered({ ...first, ticketCommitment, ticketSecret }, { choice: 5, salt })).toBe('INVALID_REQUEST');
    // Nor a vote on something that is not a question.
    const seat = (await member.getPolicy(gateId)).actions[1]!.id;
    const claim = await member.prepareClaim({ gateId, actionId: seat, secret: cards[0]!.secret });
    expect(await tampered(claim, { choice: 0, salt })).toBe('INVALID_REQUEST');
    expect((await (await stack.db()).prepare(`SELECT COUNT(*) AS n FROM operations WHERE kind = 'redeem'`).first<{ n: number }>())!.n).toBe(0);
  });

  it('takes one vote per card, also after the member list has changed', async () => {
    await member.submitClaim(first);
    await cast(cards[1]!, 1);
    // Before the first is on chain, and with another answer.
    expect(await code(cast(cards[0]!, 2))).toBe('NULLIFIER_USED');
    await stack.drain();

    const owner = await who.organiser();
    const [invite] = await owner.createInvites(gateId, 1);
    await member.enroll({ invite: invite!, secret: newcomer.secret });
    await owner.publish(gateId);
    await stack.drain();
    expect((await member.readGate(gateId)).epoch).toBe(2);
    // Added in the middle of the vote: has one like everyone else.
    await cast(newcomer, 0);
    await stack.drain();
    for (const again of [cards[0]!, newcomer]) expect(await code(cast(again, 2))).toBe('NULLIFIER_USED');
  });

  it('shows how many votes are on chain, and neither an answer nor a count', async () => {
    const list = await member.readVotes(gateId, actionId);
    expect(list).toEqual({ gateId, actionId, choices: OPTIONS, closesAt, cast: 3, votes: null });
    const raw = await stack.call('GET', `/v1/gates/${gateId}/votes/${actionId}`);
    expect(raw.data).toEqual({ choices: OPTIONS, closesAt, votes: null });
    // The organiser sees no more than that.
    const detail = JSON.stringify(await (await who.organiser()).getGate(gateId));
    expect(detail).not.toContain(first.vote!.salt.slice(2));
    expect(detail).not.toContain(first.nullifier);
    expect(soon()).toBeLessThan(closesAt);
  });
});

describe('after closing', () => {
  let late: Claim;

  it('refuses a late vote', async () => {
    late = await prepare(cards[2]!, 0);
    expect(soon()).toBeLessThan(closesAt);
    // One that goes to the contract without the service, so that nobody can open it.
    const hidden = await prepare(cards[3]!, 2);
    const { chain } = stack;
    const hash = await chain.wallet.writeContract({
      address: chain.actionGate, abi: actionGateAbi, functionName: 'redeem',
      args: [gateId, actionId, BigInt(hidden.epoch), BigInt(hidden.nullifier), hidden.ticketCommitment, hidden.points.map(BigInt) as never]
    } as never);
    expect((await chain.publicClient.waitForTransactionReceipt({ hash })).status).toBe('success');
    await stack.drain();

    await new Promise((resolve) => setTimeout(resolve, Math.max(0, closesAt * 1000 - Date.now()) + 1500));
    expect(await code(member.submitClaim(late))).toBe('ACTION_CLOSED');
    expect(await code(prepare(cards[2]!, 0))).toBe('ACTION_CLOSED');
  }, 90_000);

  it('publishes every opening, and a recount names the vote that nobody opened', async () => {
    const list = await member.readVotes(gateId, actionId);
    expect(list.votes).toHaveLength(3);
    expect(list.cast).toBe(4);
    expect(await member.recountVotes(list)).toEqual({ counts: [1, 2, 0], wrong: [], missing: 1, ok: false });
  });

  it('is caught by a recount when the list was changed', async () => {
    const list = await member.readVotes(gateId, actionId);
    const votes = list.votes!;
    const again = (changed: typeof votes) => member.recountVotes({ ...list, votes: changed });
    expect(await again([{ ...votes[0]!, choice: (votes[0]!.choice + 1) % 3 }, ...votes.slice(1)])).toMatchObject({ wrong: [votes[0]!.nullifier], missing: 2, ok: false });
    expect(await again([...votes, votes[0]!])).toMatchObject({ wrong: [votes[0]!.nullifier], missing: 1, ok: false });
    expect(await again([...votes, { nullifier: '777', choice: 0, salt: votes[0]!.salt }])).toMatchObject({ wrong: ['777'], ok: false });
    expect(await again(votes.slice(1))).toMatchObject({ wrong: [], missing: 2, ok: false });
  });

  it('can be counted by anybody with the script, which names what is missing', async () => {
    const list = await member.readVotes(gateId, actionId);
    const dir = mkdtempSync(join(tmpdir(), 'recount-'));
    const run = (votes: unknown) => {
      const file = join(dir, 'votes.json');
      writeFileSync(file, JSON.stringify({ choices: OPTIONS, votes }));
      return spawnSync(process.execPath, ['--import', 'tsx', 'scripts/recount.mjs', gateId, actionId, '--votes', file, '--rpc', stack.chain.url, '--contract', stack.chain.actionGate, '--from-block', '0'], { encoding: 'utf8' });
    };
    const honest = run(list.votes);
    expect([honest.status, honest.stderr]).toEqual([1, '']);
    expect(honest.stdout).toContain('4 votes on chain, 3 published');
    expect(honest.stdout).toMatch(/MISSING {2}\d{20,} {2}in transaction 0x[0-9a-f]{64}/);
    expect(run([{ ...list.votes![0]!, choice: (list.votes![0]!.choice + 1) % 3 }, ...list.votes!.slice(1)]).stdout).toContain(`WRONG    ${list.votes![0]!.nullifier}`);
    expect(run(null).status).toBe(3);
  }, 30_000);

  it('is right when every vote on chain has its opening', () => {
    const vote = { nullifier: '1', choice: 1, salt: `0x${'22'.repeat(32)}` as Hex };
    const { ticketCommitment } = voteTicket({ gateId, actionId, ...vote });
    expect(recount({ gateId, actionId, choices: OPTIONS, votes: [vote], cast: 1, ticketOf: () => ticketCommitment })).toEqual({ counts: [0, 1, 0], wrong: [], missing: 0, ok: true });
  });

  it('keeps no time and nothing about a member with an opening', async () => {
    const rows = (await (await stack.db()).prepare('SELECT * FROM votes').all()).results;
    expect(Object.keys(rows[0]!).sort()).toEqual(['action_id', 'choice', 'gate_id', 'nullifier', 'salt']);
    for (const c of [...cards, newcomer]) expect(JSON.stringify(rows)).not.toContain(c.commitment);
  });

  it('answers nothing for an ordinary benefit', async () => {
    const seat = (await member.getPolicy(gateId)).actions[1]!.id;
    expect((await stack.call('GET', `/v1/gates/${gateId}/votes/${seat}`)).code).toBe('NOT_FOUND');
  });
});
