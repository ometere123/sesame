// Groups and cards from before a migration, after it. The rows are written by the Worker, cut down
// to the columns the previous schema had, and carried through the migrations again.
import type { Hex } from 'viem';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Claim, IssuerClient, SaesameClient } from '../../packages/sdk/src/index.ts';
import { card, code, group, people } from './support/people.ts';
import { startStack, type Stack } from './support/stack.ts';

/** The last migration of the release that is deployed. */
const DEPLOYED = 4;

let stack: Stack;
let organiser: IssuerClient;
let member: SaesameClient;
let gateId: Hex;
let actionId: Hex;
let claim: Claim;
let invitation = '';
const [old, waits, removed] = [card(), card(), card()];

beforeAll(async () => {
  stack = await startStack(8962);
  const who = people(stack);
  organiser = await who.organiser();
  member = await who.member();
  gateId = (await organiser.createGate(group('from-before', { members: [old.commitment, removed.commitment, card().commitment] }))).gateId;
  await stack.drain();
  actionId = (await member.readGate(gateId)).policy.actions[0]!.id as Hex;
  await organiser.revoke(gateId, [removed.commitment]);
  await stack.drain();
  claim = await member.claimTicket({ gateId, actionId, secret: old.secret, onPrepared: () => {} });
  await stack.drain();
  const [used, unused] = await organiser.createInvites(gateId, 2);
  await member.enroll({ invite: used!, secret: waits.secret });
  invitation = unused!;

  const db = await stack.db();
  const tables = (await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).all<{ name: string }>()).results.map((t) => t.name);
  const rows = new Map<string, Array<Record<string, unknown>>>();
  for (const table of tables) rows.set(table, (await db.prepare(`SELECT * FROM ${table}`).all()).results);
  for (const table of tables) await db.prepare(`DROP TABLE ${table}`).run();
  await stack.migrate(0, DEPLOYED);
  for (const table of tables) {
    const columns = (await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>()).results.map((c) => c.name);
    if (!columns.length) continue;
    await db.prepare(`DELETE FROM ${table}`).run();
    for (const row of rows.get(table)!) {
      await db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `?${i + 1}`).join(', ')})`).bind(...columns.map((c) => row[c] ?? null)).run();
    }
  }
  await stack.migrate(DEPLOYED + 1);
});
afterAll(async () => {
  await stack?.stop();
});

describe('groups and cards from the deployed release', () => {
  it('keep working for members', async () => {
    const access = await member.proveAccess({ gateId, secret: old.secret });
    expect((await member.fetchResource(access, 'note')).body).toBe('Only members read this.');
    expect(await member.getRedemptionStatus(claim)).toMatchObject({ status: 'confirmed', stage: 'final' });
    expect(await code(member.claimTicket({ gateId, actionId, secret: old.secret, onPrepared: () => {} }))).toBe('NULLIFIER_USED');
    expect(await code(member.proveAccess({ gateId, secret: removed.secret }))).toBe('REVOKED');
    expect(await code(member.proveAccess({ gateId, secret: waits.secret }))).toBe('REVOKED');
  });

  it('belong to the owner and know who was waiting', async () => {
    expect(await organiser.listGates()).toEqual([expect.objectContaining({ gate_id: gateId, organiser_id: null, active_members: 2, revoked_members: 1, waiting: 1 })]);
    expect(await organiser.getGate(gateId)).toMatchObject({ unpublished: false, members: { active: 2, waiting: 1, revoked: 1, pendingInvites: 1 } });
    expect((await organiser.listMembers(gateId)).members.map((m) => [m.state, m.inviteId, m.memberUntil])).toEqual([['member', null, null], ['removed', null, null], ['member', null, null], ['waiting', null, null]]);
  });

  it('accept an invitation made before, let people in, and can be given to an organiser', async () => {
    const newcomer = card();
    expect(await member.enroll({ invite: invitation, secret: newcomer.secret })).toMatchObject({ gateId, memberUntil: null });
    await organiser.publish(gateId);
    await stack.drain();
    for (const x of [old, waits, newcomer]) expect(await code(member.proveAccess({ gateId, secret: x.secret }))).toBe('ok');
    const few = await organiser.createOrganiser('few places', { groups: 5, publicationsPerDay: 5, claims: 4 });
    // Its places were not recorded then, so they are read from the chain now.
    expect(await code(organiser.transferGate(gateId, few.id))).toBe('LIMIT_REACHED');
    await organiser.changeOrganiser(few.id, { limits: { groups: 5, publicationsPerDay: 5, claims: 5 } });
    await organiser.transferGate(gateId, few.id);
    expect((await organiser.listOrganisers())[0]!.used).toEqual({ groups: 1, publicationsPerDay: 0, claims: 5 });
    await member.claimTicket({ gateId, actionId, secret: newcomer.secret, onPrepared: () => {} });
    await stack.drain();
    expect((await member.readAction(gateId, actionId)).redeemed).toBe(2);
  });
});
