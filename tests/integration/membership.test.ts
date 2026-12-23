// Joining, waiting, ending and renewing, on the real Worker, a local chain and real proofs.
import type { Hex } from 'viem';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IssuerClient, SaesameClient } from '../../packages/sdk/src/index.ts';
import { placeholderCommitment } from '../../packages/types/src/index.ts';
import { card, code, group, people } from './support/people.ts';
import { startStack, type Stack } from './support/stack.ts';

let stack: Stack;
let organiser: IssuerClient;
let member: SaesameClient;
const DAY = 86_400;

const sql = async (query: string, ...params: unknown[]) => (await stack.db()).prepare(query).bind(...params);
const create = async (name: string, members: string[] = []) => {
  const { gateId } = await organiser.createGate(group(name, { members }));
  await stack.drain();
  return gateId;
};
const join = async (gateId: Hex, who = card(), options = {}) => {
  const [invitation] = await organiser.createInvitations(gateId, 1, options);
  const joined = await member.enroll({ invite: invitation!.code, secret: who.secret });
  return { ...who, inviteId: invitation!.inviteId, memberUntil: joined.memberUntil };
};
const waiting = async (gateId: Hex) => (await organiser.listGates()).find((g) => g.gate_id === gateId)!.waiting;
const enters = (gateId: Hex, who: { secret: Uint8Array }) => code(member.proveAccess({ gateId, secret: who.secret }));
const state = async (gateId: Hex, commitment: string) => (await organiser.listMembers(gateId)).members.find((m) => m.commitment === commitment)?.state;
const expire = async (gateId: Hex, commitment: string) => (await sql('UPDATE issuer_members SET expires_at = 1 WHERE gate_id = ?1 AND commitment = ?2', gateId, commitment)).run();

beforeAll(async () => {
  stack = await startStack(8961);
  const who = people(stack);
  organiser = await who.organiser();
  member = await who.member();
});
afterAll(async () => {
  await stack?.stop();
});

describe('a group with nobody in it', () => {
  it('starts on a placeholder that is counted nowhere and that nobody can remove, join as or renew', async () => {
    const gateId = await create('empty');
    const placeholder = placeholderCommitment(gateId).toString();
    const gate = await member.readGate(gateId);
    expect((await member.readGroup(gate)).snapshot.members).toEqual([placeholder]);
    expect(await member.checkMembership({ gateId, commitment: placeholder })).toMatchObject({ member: false, size: 0 });
    expect((await organiser.getGate(gateId)).members).toMatchObject({ active: 0, waiting: 0, revoked: 0 });
    expect(await organiser.listMembers(gateId)).toEqual({ pending: false, members: [], invitations: [] });
    expect((await organiser.listGates()).find((g) => g.gate_id === gateId)).toMatchObject({ active_members: 0, waiting: 0 });
    expect(await code(organiser.revoke(gateId, [placeholder]))).toBe('NOT_FOUND');
    expect(await code(organiser.renew(gateId, [placeholder], 3))).toBe('NOT_FOUND');
    const [invitation] = await organiser.createInvitations(gateId, 1);
    expect((await stack.call('POST', '/v1/enrollments', { body: { invite: invitation!.code, commitment: placeholder } })).code).toBe('INVALID_REQUEST');

    const first = await join(gateId);
    await organiser.publish(gateId);
    await stack.drain();
    expect(await enters(gateId, first)).toBe('ok');
    expect(await member.checkMembership({ gateId, commitment: first.commitment })).toMatchObject({ member: true, size: 1 });
  });

  it('can lose its only member, although the chain refuses an empty root', async () => {
    const only = card();
    const gateId = await create('single', [only.commitment]);
    expect(await enters(gateId, only)).toBe('ok');
    await organiser.revoke(gateId, [only.commitment]);
    await stack.drain();
    expect((await member.readGate(gateId)).epoch).toBe(2);
    expect(await enters(gateId, only)).toBe('REVOKED');
    expect(await organiser.getGate(gateId)).toMatchObject({ unpublished: false, members: { active: 0, revoked: 1 } });
    const next = await join(gateId);
    await organiser.publish(gateId);
    await stack.drain();
    expect(await enters(gateId, next)).toBe('ok');
    expect(await enters(gateId, only)).toBe('REVOKED');
  });
});

describe('people who wait', () => {
  it('are counted until the organiser publishes, and are named by the id of their invitation', async () => {
    const member1 = card();
    const gateId = await create('waiting', [member1.commitment]);
    const [a, b] = [await join(gateId), await join(gateId)];
    expect(await waiting(gateId)).toBe(2);
    expect(await member.checkMembership({ gateId, commitment: a.commitment })).toMatchObject({ member: false, size: 1 });
    const list = await organiser.listMembers(gateId);
    expect(list.members).toEqual([
      { commitment: member1.commitment, inviteId: null, byWallet: false, memberUntil: null, state: 'member' },
      { commitment: a.commitment, inviteId: a.inviteId, byWallet: false, memberUntil: null, state: 'waiting' },
      { commitment: b.commitment, inviteId: b.inviteId, byWallet: false, memberUntil: null, state: 'waiting' }
    ]);
    expect(await organiser.getGate(gateId)).toMatchObject({ unpublished: false, members: { active: 1, waiting: 2 } });
    await organiser.publish(gateId);
    expect(await waiting(gateId)).toBe(0);
    await stack.drain();
    expect(await waiting(gateId)).toBe(0);
    expect(await enters(gateId, a)).toBe('ok');
    expect(await enters(gateId, b)).toBe('ok');
  });

  it('are not let in when somebody else is removed', async () => {
    const [stays, goes] = [card(), card()];
    const gateId = await create('removal-only', [stays.commitment, goes.commitment]);
    const hopeful = await join(gateId);
    await organiser.revoke(gateId, [goes.commitment]);
    await stack.drain();
    expect(await enters(gateId, goes)).toBe('REVOKED');
    expect(await enters(gateId, hopeful)).toBe('REVOKED');
    expect(await enters(gateId, stays)).toBe('ok');
    expect(await waiting(gateId)).toBe(1);
    await organiser.publish(gateId);
    await stack.drain();
    expect(await enters(gateId, hopeful)).toBe('ok');
  });

  it('can be turned away without a transaction, also while a publication is being prepared', async () => {
    const gateId = await create('turned-away', [card().commitment]);
    const [no, yes] = [await join(gateId), await join(gateId)];
    const answer = await organiser.revoke(gateId, [no.commitment]);
    expect(answer).toMatchObject({ epoch: 1, operationId: null });
    expect(await state(gateId, no.commitment)).toBe('removed');
    await organiser.publish(gateId);
    await stack.drain();
    expect(await enters(gateId, no)).toBe('REVOKED');
    expect(await enters(gateId, yes)).toBe('ok');

    // The publication has read the list and waits for the chain when the refusal arrives.
    const late = await join(gateId);
    stack.rpcProxy.hold();
    const publishing = code(organiser.publish(gateId));
    await stack.rpcProxy.waiting(1);
    const refusing = code(organiser.revoke(gateId, [late.commitment]));
    await stack.rpcProxy.waiting(2);
    stack.rpcProxy.releaseAll();
    const outcomes = [await publishing, await refusing];
    await stack.drain();
    // Whichever came first, what the chain enforces is what the list says.
    expect(outcomes).toContain('ok');
    expect(await enters(gateId, late)).toBe((await state(gateId, late.commitment)) === 'member' ? 'ok' : 'REVOKED');
    expect((await organiser.getGate(gateId)).unpublished).toBe(false);
  });
});

describe('memberships that end', () => {
  it('end at midnight, and say so to the member and the organiser but never in the public group file', async () => {
    const gateId = await create('dated', [card().commitment]);
    const dated = await join(gateId, card(), { memberDays: 30 });
    expect(dated.memberUntil! % DAY).toBe(0);
    expect(dated.memberUntil! - Date.now() / 1000).toBeGreaterThan(30 * DAY);
    expect(dated.memberUntil! - Date.now() / 1000).toBeLessThanOrEqual(31 * DAY);
    await organiser.publish(gateId);
    await stack.drain();
    expect((await organiser.listMembers(gateId)).members[1]).toMatchObject({ memberUntil: dated.memberUntil, state: 'member' });
    const file = await stack.call('GET', `/v1/gates/${gateId}/snapshots/2`);
    expect(Object.keys(JSON.parse(file.text) as object)).toEqual(['v', 'chainId', 'registry', 'gateId', 'epoch', 'treeDepth', 'tree', 'members']);
    expect(file.text).not.toContain(String(dated.memberUntil));
    expect((await stack.call('GET', `/v1/gates/${gateId}`)).text).not.toMatch(/until|expires/i);
  });

  it('are removed together by the scheduled job, without letting in anybody who waits', async () => {
    const gateId = await create('ending', [card().commitment]);
    const [a, b, keeps] = [await join(gateId, card(), { memberDays: 1 }), await join(gateId, card(), { memberDays: 1 }), await join(gateId, card(), { memberDays: 400 })];
    await organiser.publish(gateId);
    await stack.drain();
    const hopeful = await join(gateId);
    const lateJoiner = await join(gateId, card(), { memberDays: 1 });
    for (const x of [a, b, lateJoiner]) await expire(gateId, x.commitment);
    // Until the job runs, the chain still admits them.
    expect(await enters(gateId, a)).toBe('ok');
    expect(await stack.runJob('cleanup')).toContain('memberships=1/1');
    await stack.drain();
    expect((await member.readGate(gateId)).epoch).toBe(3);
    for (const x of [a, b, lateJoiner]) {
      expect(await enters(gateId, x)).toBe('REVOKED');
      expect(await state(gateId, x.commitment)).toBe('expired');
    }
    expect(await enters(gateId, keeps)).toBe('ok');
    expect(await enters(gateId, hopeful)).toBe('REVOKED');
    expect(await waiting(gateId)).toBe(1);
    expect(await stack.runJob('cleanup')).toContain('memberships=0/0');
    expect((await organiser.listActivity()).find((x) => x.action === 'member.expire')).toMatchObject({ actor: 'service', gate_id: gateId, detail: 'epoch 3, 3 expired' });
  });

  it('looks after a bounded number of groups in one run, and all of them in the end', async () => {
    const gates = [];
    for (let i = 0; i < 5; i++) {
      const ending = card();
      const gateId = await create(`many-${i}`, [ending.commitment, card().commitment]);
      await expire(gateId, ending.commitment);
      gates.push({ gateId, ending });
    }
    expect(await stack.runJob('cleanup')).toContain('memberships=3/5');
    await stack.drain();
    expect(await stack.runJob('cleanup')).toContain('memberships=2/2');
    await stack.drain();
    for (const { gateId, ending } of gates) expect(await enters(gateId, ending)).toBe('REVOKED');
  });

  it('tries again when a removal never reached the chain', async () => {
    const [ending, other] = [card(), card()];
    const gateId = await create('stuck', [ending.commitment, other.commitment]);
    await organiser.revoke(gateId, [ending.commitment]);
    await (await sql(`UPDATE operations SET status = 'rejected', reason = 'REVERTED' WHERE gate_id = ?1 AND kind = 'advance_root'`, gateId)).run();
    expect(await organiser.getGate(gateId)).toMatchObject({ unpublished: true });
    expect(await stack.runJob('cleanup')).toContain('memberships=1/1');
    await stack.drain();
    expect(await enters(gateId, ending)).toBe('REVOKED');
    expect(await enters(gateId, other)).toBe('ok');
    expect(await organiser.getGate(gateId)).toMatchObject({ unpublished: false });
  });

  it('can be renewed before the end by the organiser or with a new invitation', async () => {
    const gateId = await create('renewing', [card().commitment]);
    const dated = await join(gateId, card(), { memberDays: 1 });
    await organiser.publish(gateId);
    await stack.drain();
    await organiser.renew(gateId, [dated.commitment], 60);
    const until = async () => (await organiser.listMembers(gateId)).members.find((m) => m.commitment === dated.commitment)!;
    expect((await until()).memberUntil! - Date.now() / 1000).toBeGreaterThan(60 * DAY);
    const again = await join(gateId, dated, { memberDays: 90 });
    expect(await until()).toEqual({ commitment: dated.commitment, inviteId: again.inviteId, byWallet: false, memberUntil: again.memberUntil, state: 'member' });
    expect(await waiting(gateId)).toBe(0);
    // The chain was not involved, and the member never lost access.
    expect((await member.readGate(gateId)).epoch).toBe(2);
    expect(await enters(gateId, dated)).toBe('ok');
    await organiser.renew(gateId, [dated.commitment], null);
    expect((await until()).memberUntil).toBeNull();
    expect(await code(join(gateId, dated))).toBe('ALREADY_ENROLLED');
  });

  it('come back after the end with the same card, which still cannot claim twice', async () => {
    const gateId = await create('returning', [card().commitment]);
    const actionId = (await member.readGate(gateId)).policy.actions[0]!.id as Hex;
    const back = await join(gateId, card(), { memberDays: 1 });
    await organiser.publish(gateId);
    await stack.drain();
    await member.claimTicket({ gateId, actionId, secret: back.secret, onPrepared: () => {} });
    await stack.drain();
    await expire(gateId, back.commitment);
    await stack.runJob('cleanup');
    await stack.drain();
    expect(await enters(gateId, back)).toBe('REVOKED');

    await join(gateId, back, { memberDays: 30 });
    expect(await waiting(gateId)).toBe(1);
    expect(await enters(gateId, back)).toBe('REVOKED');
    await organiser.publish(gateId);
    await stack.drain();
    expect(await enters(gateId, back)).toBe('ok');
    expect(await organiser.listMembers(gateId)).toMatchObject({ members: [{}, { state: 'member' }] });
    expect(await code(member.claimTicket({ gateId, actionId, secret: back.secret, onPrepared: () => {} }))).toBe('NULLIFIER_USED');

    // The organiser can do the same without an invitation, for somebody removed by hand.
    await organiser.revoke(gateId, [back.commitment]);
    await stack.drain();
    expect(await state(gateId, back.commitment)).toBe('removed');
    await organiser.renew(gateId, [back.commitment], null);
    expect(await state(gateId, back.commitment)).toBe('waiting');
    await organiser.publish(gateId);
    await stack.drain();
    expect(await enters(gateId, back)).toBe('ok');
  });
});
