// Every role against every issuer route, on the real Worker and a local chain.
import type { Hex } from 'viem';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { card, code, group, people } from './support/people.ts';
import { hex, sha256, startStack, type Stack } from './support/stack.ts';

// Loaded by address, because the Worker's own types do not belong in the tests' project.
const { issuer: routes } = (await import(new URL('../../apps/api/src/issuer.ts', import.meta.url).href)) as { issuer: { routes: Array<{ method: string; path: string }> } };

let stack: Stack;
let who: ReturnType<typeof people>;
const LIMITS = { groups: 3, publicationsPerDay: 4, claims: 20 };
const keys = {} as Record<'owner' | 'ada' | 'ben' | 'helper' | 'idle', string>;
const ids = {} as Record<'ada' | 'ben' | 'helper' | 'idle', string>;
let adaGate: Hex;
let adaOther: Hex;
let benGate: Hex;

const row = async (sql: string, ...params: unknown[]) => (await (await stack.db()).prepare(sql).bind(...params).first<Record<string, unknown>>())!;
const as = (key: string, method: string, path: string, body?: unknown) => stack.call<Record<string, unknown>>(method, `/v1/issuer${path}`, { token: key, ...(body === undefined ? {} : { body }) });

beforeAll(async () => {
  stack = await startStack(8960);
  who = people(stack);
  keys.owner = stack.adminToken;
  const owner = await who.organiser();
  for (const name of ['ada', 'ben'] as const) {
    const made = await owner.createOrganiser(name, LIMITS);
    ids[name] = made.id;
    keys[name] = made.key;
  }
  const ada = await who.organiser(keys.ada);
  const ben = await who.organiser(keys.ben);
  adaGate = (await ada.createGate(group('reading-room'))).gateId;
  adaOther = (await ada.createGate(group('second-room'))).gateId;
  // The same name as Ada's: neither may learn of the other's group from it.
  benGate = (await ben.createGate(group('reading-room'))).gateId;
  const helper = await ada.createHelper('front desk', [adaGate]);
  ids.helper = helper.id;
  keys.helper = helper.key;
  const idle = await ada.createHelper('nobody', []);
  ids.idle = idle.id;
  keys.idle = idle.key;
  await stack.drain();
});
afterAll(async () => {
  await stack?.stop();
});

type Who = keyof typeof keys;
interface Case {
  /** Method and path as registered. */
  route: string;
  body?: (gate: Hex) => unknown;
  path?: (gate: Hex) => string;
  /** The answer for each caller. A number is an HTTP status, a string an error code. */
  expect: Record<Who, number | string>;
}
/** Of Ada's group. Ben is another organiser and `idle` a helper of Ada's who was not given it. */
const NO_GROUP = { owner: 200, ada: 200, ben: 'NOT_FOUND', helper: 'FORBIDDEN', idle: 'NOT_FOUND' } as const;
const OWNER_ONLY = { owner: 200, ada: 'FORBIDDEN', ben: 'FORBIDDEN', helper: 'FORBIDDEN', idle: 'FORBIDDEN' } as const;
const NO_HELPERS = { owner: 200, ada: 200, ben: 200, helper: 'FORBIDDEN', idle: 'FORBIDDEN' } as const;
/** What an allowed caller is told about a request that asks for nothing possible. Proves who got past the checks. */
const reached = <T extends Record<Who, number | string>>(expected: T, answer: number | string) =>
  Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v === 200 ? answer : v])) as Record<Who, number | string>;
const nobody = `0x${'77'.repeat(32)}`;

const CASES: Case[] = [
  { route: 'GET /me', expect: { owner: 200, ada: 200, ben: 200, helper: 200, idle: 200 } },
  { route: 'GET /gates', expect: { owner: 200, ada: 200, ben: 200, helper: 200, idle: 200 } },
  { route: 'POST /gates', body: () => ({ ...group('never'), audiences: ['https://elsewhere.test'] }), expect: reached(NO_HELPERS, 'INVALID_REQUEST') },
  { route: 'GET /gates/:gateId', path: (g) => `/gates/${g}`, expect: NO_GROUP },
  { route: 'GET /gates/:gateId/members', path: (g) => `/gates/${g}/members`, expect: NO_GROUP },
  { route: 'POST /gates/:gateId/renewals', path: (g) => `/gates/${g}/renewals`, body: () => ({ commitments: ['5'], memberDays: 3 }), expect: reached(NO_GROUP, 'NOT_FOUND') },
  { route: 'POST /gates/:gateId/resources/:resourceId', path: (g) => `/gates/${g}/resources/nothing`, body: () => ({ body: 'x' }), expect: reached(NO_GROUP, 'NOT_FOUND') },
  { route: 'POST /gates/:gateId/owner', path: (g) => `/gates/${g}/owner`, body: () => ({ organiserId: 'org_0000000000000000' }), expect: reached(OWNER_ONLY, 'NOT_FOUND') },
  { route: 'GET /roots/:gateId', path: (g) => `/roots/${g}`, expect: NO_GROUP },
  { route: 'GET /operations', expect: NO_HELPERS },
  { route: 'GET /activity', expect: NO_HELPERS },
  { route: 'GET /relayers', expect: OWNER_ONLY },
  { route: 'POST /invites', body: (g) => ({ gateId: g, count: 1 }), expect: { owner: 201, ada: 201, ben: 'NOT_FOUND', helper: 201, idle: 'NOT_FOUND' } },
  { route: 'POST /demo-passes', body: () => ({ count: 1, ttlHours: 1 }), expect: reached(OWNER_ONLY, 201) },
  { route: 'POST /publish', body: (g) => ({ gateId: g }), expect: reached(NO_GROUP, 'INVALID_REQUEST') },
  { route: 'POST /revocations', body: (g) => ({ gateId: g, commitments: ['5'] }), expect: reached(NO_GROUP, 'NOT_FOUND') },
  { route: 'POST /pause', body: (g) => ({ gateId: g, paused: false }), expect: reached(NO_GROUP, 202) },
  { route: 'GET /websites', expect: { owner: 200, ada: 200, ben: 200, helper: 'FORBIDDEN', idle: 'FORBIDDEN' } },
  { route: 'POST /websites', body: () => ({ origin: 'https://shop.example' }), expect: { owner: 201, ada: 201, ben: 201, helper: 'FORBIDDEN', idle: 'FORBIDDEN' } },
  { route: 'POST /websites/:id', path: () => '/websites/0000000000000000', body: () => ({ state: 'approved' }), expect: reached(OWNER_ONLY, 'NOT_FOUND') },
  { route: 'GET /organisers', expect: OWNER_ONLY },
  { route: 'POST /organisers', body: () => ({ label: 'new', limits: LIMITS }), expect: reached(OWNER_ONLY, 201) },
  { route: 'POST /organisers/:id', path: () => '/organisers/org_0000000000000000', body: () => ({}), expect: reached(OWNER_ONLY, 'NOT_FOUND') },
  { route: 'POST /organisers/:id/key', path: () => '/organisers/org_0000000000000000/key', body: () => ({}), expect: reached(OWNER_ONLY, 'NOT_FOUND') },
  { route: 'GET /gates/:gateId/wallet-rule', path: (g) => `/gates/${g}/wallet-rule`, expect: NO_GROUP },
  { route: 'POST /gates/:gateId/wallet-rule', path: (g) => `/gates/${g}/wallet-rule`, body: () => ({ rule: null }), expect: NO_GROUP },
  // This service has no bot token, which is what an allowed caller is told.
  { route: 'GET /telegram', expect: OWNER_ONLY },
  { route: 'POST /telegram/webhook', body: () => ({}), expect: reached(OWNER_ONLY, 'NOT_CONFIGURED') },
  { route: 'GET /gates/:gateId/door', path: (g) => `/gates/${g}/door`, expect: NO_GROUP },
  { route: 'POST /gates/:gateId/door', path: (g) => `/gates/${g}/door`, body: () => ({}), expect: reached(NO_GROUP, 'NOT_CONFIGURED') },
  { route: 'POST /gates/:gateId/door/remove', path: (g) => `/gates/${g}/door/remove`, body: () => ({}), expect: reached(NO_GROUP, 'NOT_FOUND') },
  { route: 'GET /helpers', expect: NO_HELPERS },
  { route: 'POST /helpers', body: (g) => ({ label: 'x', gateIds: [g] }), expect: { owner: 'NOT_FOUND', ada: 201, ben: 'NOT_FOUND', helper: 'FORBIDDEN', idle: 'FORBIDDEN' } },
  { route: 'POST /helpers/:id', path: () => `/helpers/${ids.idle}`, body: () => ({ label: 'nobody' }), expect: { owner: 'NOT_FOUND', ada: 200, ben: 'NOT_FOUND', helper: 'FORBIDDEN', idle: 'FORBIDDEN' } },
  { route: 'POST /helpers/:id/key', path: () => '/helpers/hlp_0000000000000000/key', body: () => ({}), expect: reached(NO_HELPERS, 'NOT_FOUND') }
];

describe('every role against every route', () => {
  it('knows every route there is', () => {
    const registered = [...new Set(routes.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`))].sort();
    expect(CASES.map((c) => c.route).sort()).toEqual(registered);
  });

  it.each(CASES.map((c) => [c.route, c] as const))('%s', async (_name, c) => {
    const [method, path] = c.route.split(' ') as [string, string];
    for (const [caller, expected] of Object.entries(c.expect) as Array<[Who, number | string]>) {
      const answer = await as(keys[caller], method, c.path?.(adaGate) ?? path, c.body?.(adaGate));
      expect([caller, typeof expected === 'number' ? answer.status : answer.code]).toEqual([caller, expected]);
    }
    for (const key of [hex(32), 'x'.repeat(43)]) expect((await as(key, method, c.path?.(adaGate) ?? path, c.body?.(adaGate))).status).toBe(401);
  });

  it('answers for another organiser’s group exactly as for one that does not exist', async () => {
    for (const c of CASES.filter((x) => x.path?.(adaGate).includes(adaGate) || JSON.stringify(x.body?.(adaGate) ?? '').includes(adaGate))) {
      const [method, path] = c.route.split(' ') as [string, string];
      const ask = async (gate: Hex) => {
        const { requestId: _id, ...rest } = (await as(keys.ben, method, c.path?.(gate) ?? path, c.body?.(gate))).envelope!;
        return rest;
      };
      expect([c.route, await ask(adaGate)]).toEqual([c.route, await ask(nobody as Hex)]);
    }
  });
});

describe('what each role sees', () => {
  it('lists only the groups that are theirs, and to a helper only what inviting needs', async () => {
    const list = async (key: string) => (await as(key, 'GET', '/gates')).data.gates as Array<Record<string, unknown>>;
    expect((await list(keys.ada)).map((g) => g.gate_id).sort()).toEqual([adaGate, adaOther].sort());
    expect((await list(keys.ben)).map((g) => [g.gate_id, g.name])).toEqual([[benGate, 'reading-room']]);
    expect(await list(keys.helper)).toEqual([{ gate_id: adaGate, name: 'reading-room', title: 'Group reading-room', created_at: expect.any(Number), waiting: 0 }]);
    expect(await list(keys.idle)).toEqual([]);
    expect((await list(keys.owner)).map((g) => g.organiser_id)).toEqual([ids.ada, ids.ada, ids.ben]);
  });

  it('keeps transactions and the activity log to their own groups', async () => {
    const seen = async (key: string, path: string, field: string) => new Set(((await as(key, 'GET', path)).data[field] as Array<{ gate_id: string }>).map((o) => o.gate_id).filter(Boolean));
    expect(await seen(keys.ben, '/operations', 'operations')).toEqual(new Set([benGate]));
    expect(await seen(keys.ben, '/activity', 'activity')).toEqual(new Set([benGate]));
    expect((await seen(keys.owner, '/operations', 'operations')).size).toBe(3);
  });

  it('records who acted', async () => {
    const activity = await (await who.organiser(keys.ada)).listActivity();
    expect(activity.find((a) => a.action === 'invite.create' && a.actor === ids.helper)).toMatchObject({ label: 'front desk', gate_id: adaGate });
    expect(activity.find((a) => a.action === 'gate.create' && a.gate_id === adaGate)).toMatchObject({ actor: ids.ada, label: 'ada' });
    expect(activity.some((a) => a.actor === 'owner' && a.action === 'gate.pause')).toBe(false);
    expect(activity.some((a) => a.actor === 'owner' && a.gate_id === adaGate)).toBe(true);
  });
});

describe('access keys', () => {
  it('stores hashes only', async () => {
    const dump = JSON.stringify((await (await stack.db()).prepare('SELECT * FROM staff').all()).results);
    for (const key of [keys.ada, keys.ben, keys.helper]) {
      expect(dump).not.toContain(key);
      expect(dump).toContain(sha256(key));
    }
    expect(JSON.stringify((await as(keys.owner, 'GET', '/organisers')).data)).not.toMatch(/key|hash/i);
  });

  it('stops at once when suspended, with the helpers, and comes back', async () => {
    const owner = await who.organiser();
    const ada = await who.organiser(keys.ada);
    await ada.changeHelper(ids.helper, { suspended: true });
    expect((await as(keys.helper, 'GET', '/gates')).code).toBe('SUSPENDED');
    await ada.changeHelper(ids.helper, { suspended: false });
    expect((await as(keys.helper, 'GET', '/gates')).status).toBe(200);

    await owner.changeOrganiser(ids.ada, { suspended: true });
    for (const key of [keys.ada, keys.helper, keys.idle]) {
      expect((await as(key, 'GET', '/me')).code).toBe('SUSPENDED');
      expect((await as(key, 'POST', '/invites', { gateId: adaGate, count: 1 })).code).toBe('SUSPENDED');
    }
    expect((await as(keys.ben, 'GET', '/me')).status).toBe(200);
    await owner.changeOrganiser(ids.ada, { suspended: false });
    expect((await as(keys.helper, 'POST', '/invites', { gateId: adaGate, count: 1 })).status).toBe(201);
  });

  it('replaces a key, and the old one is unknown from then on', async () => {
    const ada = await who.organiser(keys.ada);
    const old = keys.idle;
    keys.idle = (await ada.replaceHelperKey(ids.idle)).key;
    expect((await as(old, 'GET', '/me')).status).toBe(401);
    expect((await as(keys.idle, 'GET', '/me')).data).toMatchObject({ id: ids.idle, role: 'helper' });
    const before = keys.ben;
    keys.ben = (await (await who.organiser()).replaceOrganiserKey(ids.ben)).key;
    expect((await as(before, 'GET', '/me')).status).toBe(401);
    expect((await as(keys.ben, 'GET', '/me')).status).toBe(200);
  });
});

describe('limits', () => {
  it('counts groups, publications and places, even when requests arrive together', async () => {
    const made = await (await who.organiser()).createOrganiser('small', { groups: 2, publicationsPerDay: 1, claims: 7 });
    const small = await who.organiser(made.key);
    // Five places each: the second passes the limit on places, the smaller one after it the limit on groups.
    const together = await Promise.all(['one', 'two', 'three'].map((n) => code(small.createGate(group(`small-${n}`)))));
    expect(together.sort()).toEqual(['LIMIT_REACHED', 'LIMIT_REACHED', 'ok']);
    const few = { actions: [{ name: 'few-seats', title: 'Seat', deadline: Math.floor(Date.now() / 1000) + 86_400, capacity: 1 }] };
    expect(await code(small.createGate(group('small-few', few)))).toBe('ok');
    expect(await code(small.createGate(group('small-last', { actions: [] })))).toBe('LIMIT_REACHED');
    expect((await small.getAccount()).used).toEqual({ groups: 2, publicationsPerDay: 0, claims: 6 });
    await stack.drain();

    const [first, second] = await small.listGates();
    const changes = await Promise.all([code(small.setPaused(first!.gate_id, true)), code(small.setPaused(second!.gate_id, true)), code(small.setPaused(first!.gate_id, true))]);
    expect(changes.sort()).toEqual(['LIMIT_REACHED', 'LIMIT_REACHED', 'ok']);
    const [invitation] = await small.createInvitations(first!.gate_id, 1);
    const newcomer = card();
    await (await who.member()).enroll({ invite: invitation!.code, secret: newcomer.secret });
    await stack.drain();
    expect(await code(small.publish(first!.gate_id))).toBe('LIMIT_REACHED');
    // The owner is not bound by an organiser's limit, and a new day starts from nothing.
    const owner = await who.organiser();
    expect(await code(owner.setPaused(first!.gate_id, false))).toBe('ok');
    await (await stack.db()).prepare('UPDATE audit_log SET at = at - 86400 WHERE actor = ?1').bind(made.id).run();
    expect(await code(small.publish(first!.gate_id))).toBe('ok');
    await stack.drain();
  });
});

describe('moving a group', () => {
  it('takes it from one organiser and their helpers and gives it to another', async () => {
    const owner = await who.organiser();
    await (await who.organiser(keys.ada)).changeHelper(ids.idle, { gateIds: [adaOther] });
    expect((await as(keys.idle, 'POST', '/invites', { gateId: adaOther, count: 1 })).status).toBe(201);
    await owner.transferGate(adaOther, ids.ben);
    expect((await as(keys.ada, 'GET', `/gates/${adaOther}`)).code).toBe('NOT_FOUND');
    expect((await as(keys.idle, 'POST', '/invites', { gateId: adaOther, count: 1 })).code).toBe('NOT_FOUND');
    expect((await as(keys.ben, 'GET', `/gates/${adaOther}`)).status).toBe(200);
    expect(await row('SELECT COUNT(*) AS n FROM helper_gates WHERE gate_id = ?1', adaOther)).toEqual({ n: 0 });
    // Ben cannot give Ada's helper a group, nor reach the helper at all.
    expect((await as(keys.ben, 'POST', `/helpers/${ids.idle}`, { gateIds: [adaOther] })).code).toBe('NOT_FOUND');
  });

  it('refuses a move past the new organiser’s limits, to somebody suspended or unknown', async () => {
    const owner = await who.organiser();
    const tiny = await owner.createOrganiser('tiny', { groups: 0, publicationsPerDay: 1, claims: 100 });
    expect(await code(owner.transferGate(adaOther, tiny.id))).toBe('LIMIT_REACHED');
    await owner.changeOrganiser(tiny.id, { limits: { groups: 5, publicationsPerDay: 1, claims: 1 } });
    expect(await code(owner.transferGate(adaOther, tiny.id))).toBe('LIMIT_REACHED');
    await owner.changeOrganiser(tiny.id, { limits: { groups: 5, publicationsPerDay: 1, claims: 100 }, suspended: true });
    expect(await code(owner.transferGate(adaOther, tiny.id))).toBe('NOT_FOUND');
    expect(await code(owner.transferGate(adaOther, 'org_ffffffffffffffff'))).toBe('NOT_FOUND');
    expect((await row('SELECT organiser_id FROM gates WHERE gate_id = ?1', adaOther)).organiser_id).toBe(ids.ben);
    await owner.transferGate(adaOther, null);
    expect((await as(keys.ben, 'GET', `/gates/${adaOther}`)).code).toBe('NOT_FOUND');
  });
});
