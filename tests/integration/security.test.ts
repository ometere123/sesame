// Adversarial behaviour against the real Worker and contracts, in isolated local infrastructure:
// obsolete clients, floods, invitation handling and the two demo lanes.
import type { Hex } from 'viem';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commitmentOf, newHolderSecret, proveMembership, verifySnapshot } from '../../packages/proofs/src/index.ts';
import {
  loginMessage, loginScope, solveAdmission,
  type AdmissionPuzzle, type ChallengeView, type GateView, type GrantView, MAX_MEMBERS
} from '../../packages/types/src/index.ts';
import { ARTIFACTS } from './support/chain.ts';
import { APP, hex, sha256, startStack, type Stack } from './support/stack.ts';

let stack: Stack;
let gateId: Hex;
const members = Array.from({ length: 6 }, () => newHolderSecret()); // fictional
const commitmentString = () => commitmentOf(newHolderSecret()).toString();

const admin = <T>(method: string, path: string, body?: unknown) => stack.call<T>(method, `/v1/issuer${path}`, { body, token: stack.adminToken });
const sql = async (statement: string, ...params: unknown[]) => (await stack.db()).prepare(statement).bind(...params);
const count = async (statement: string, ...params: unknown[]) => ((await (await sql(statement, ...params)).first<{ n: number }>())?.n ?? 0);

async function newGate(name: string, list: string[]): Promise<Hex> {
  const created = await admin<{ gateId: Hex }>('POST', '/gates', {
    name, title: name, audiences: [APP], issuerStatement: 'Fictional members.',
    resources: [{ id: 'page', title: 'Page', audiences: [APP], body: 'text' }],
    actions: [{ name: name === 'security' ? 'security-seat' : `${name}-seat`, title: 'Seat', deadline: Math.floor(Date.now() / 1000) + 86_400, capacity: 5 }],
    members: list
  });
  expect(created.status).toBe(202);
  await stack.drain();
  return created.data.gateId;
}

const askChallenge = (gate: Hex, work?: unknown) =>
  stack.call<ChallengeView>('POST', '/v1/challenges', { body: { gateId: gate, audience: APP, purpose: 'login', protocol: 2, ...(work ? { work } : {}) } });

/** What the SDK does: ask, and if the service is busy, do the work and ask again. */
async function challenge(gate = gateId) {
  const first = await askChallenge(gate);
  const puzzle = first.envelope?.error?.admission;
  return puzzle ? askChallenge(gate, await solveAdmission(puzzle)) : first;
}

async function loginBody(secret: Uint8Array, issued: ChallengeView) {
  const gate = (await stack.call<GateView>('GET', `/v1/gates/${gateId}`)).data;
  const text = (await stack.call('GET', `/v1/gates/${gateId}/snapshots/${gate.epoch}`)).text;
  const { group } = verifySnapshot(text, { registry: stack.chain.registry, gateId, epoch: gate.epoch, root: BigInt(gate.root), snapshotHash: gate.snapshotHash });
  const holderNonce: Hex = `0x${hex(32)}`;
  const context = { chainId: 97, registry: stack.chain.registry, gateId, epoch: gate.epoch, root: group.root, challengeId: issued.challengeId, nonce: issued.nonce, holderNonce, audience: APP, expiresAt: issued.expiresAt };
  const proof = await proveMembership({ secret, group, scope: loginScope(context), message: loginMessage(context), artifacts: ARTIFACTS });
  return { gateId, challengeId: issued.challengeId, nonce: issued.nonce, holderNonce, audience: APP, proof };
}

const verify = (body: unknown) => stack.call<GrantView>('POST', '/v1/verify', { body });
const clearCounters = async () => (await sql('DELETE FROM rate_counters')).run();
/** Allowances are per clock minute, so a test that fills one must not run into the next. */
async function withinOneMinute(seconds: number) {
  const left = 60_000 - (Date.now() % 60_000);
  if (left < seconds * 1000) await new Promise((resolve) => setTimeout(resolve, left + 50));
}

beforeAll(async () => {
  stack = await startStack(8957);
  gateId = await newGate('security', members.map((s) => commitmentOf(s).toString()));
});
afterAll(async () => {
  await stack?.stop();
});

describe('login protocol', () => {
  it('tells an obsolete client to upgrade before it can build a linkable proof', async () => {
    const legacy = await stack.call('POST', '/v1/challenges', { body: { gateId, audience: APP, purpose: 'login' } });
    expect(legacy.status).toBe(426);
    expect(legacy.code).toBe('CLIENT_UPGRADE_REQUIRED');
    const issued = (await challenge()).data;
    const { holderNonce: _left, ...old } = await loginBody(members[0]!, issued);
    expect((await verify(old)).code).toBe('CLIENT_UPGRADE_REQUIRED');
  });

  it('rejects missing, malformed and noncanonical holder randomness', async () => {
    const issued = (await challenge()).data;
    const body = await loginBody(members[0]!, issued);
    for (const holderNonce of [`0x${'0'.repeat(64)}`, `0x${'AB'.repeat(32)}`, `0x${'ab'.repeat(31)}`, 'ab'.repeat(32), 7, null]) {
      expect((await verify({ ...body, holderNonce })).code).toBe('INVALID_REQUEST');
    }
    expect((await verify({ ...body, holderNonce: `0x${hex(32)}` })).code).toBe('BAD_PROOF');
  });

  it('grants once per proof, and stores nothing of the holder randomness', async () => {
    const body = await loginBody(members[1]!, (await challenge()).data);
    expect((await verify(body)).status).toBe(200);
    expect((await verify(body)).code).toBe('CHALLENGE_USED');
    const dump = JSON.stringify([
      (await (await sql('SELECT * FROM challenges')).all()).results,
      (await (await sql('SELECT * FROM operations')).all()).results,
      (await (await sql('SELECT * FROM rate_counters')).all()).results
    ]);
    expect(dump).not.toContain(body.holderNonce.slice(2));
    expect(dump).not.toContain(body.proof.nullifier);
  });

  it('refuses an expired challenge', async () => {
    const body = await loginBody(members[2]!, (await challenge()).data);
    await (await sql('UPDATE challenges SET expires_at = 1 WHERE challenge_id = ?1', body.challengeId)).run();
    expect((await verify(body)).code).toBe('INVALID_CHALLENGE');
  });
});

describe('abuse of shared capacity', () => {
  it('lets no malformed or unknown request take anyone’s place', async () => {
    await clearCounters();
    for (let i = 0; i < 20; i++) {
      await stack.call('POST', '/v1/challenges', { body: { gateId: `0x${hex(32)}`, audience: APP, purpose: 'login', protocol: 2 } });
      await stack.call('POST', '/v1/challenges', { body: { gateId, audience: 'https://evil.example', purpose: 'login', protocol: 2 } });
      await stack.call('POST', '/v1/verify', { body: { nonsense: true } });
      await verify({ gateId, challengeId: `0x${hex(32)}`, nonce: `0x${hex(32)}`, holderNonce: `0x${hex(32)}`, audience: APP, proof: { merkleTreeDepth: 10, merkleTreeRoot: '1', nullifier: '1', message: '1', scope: '1', points: Array(8).fill('1') } });
    }
    expect(await count('SELECT COUNT(*) AS n FROM rate_counters')).toBe(0);
  });

  it('bounds what one challenge can cost, so junk proofs cannot crowd out other holders', async () => {
    const mine = (await challenge()).data;
    const theirs = (await challenge()).data;
    const good = await loginBody(members[3]!, theirs);
    const junk = { ...(await loginBody(members[3]!, mine)), holderNonce: `0x${hex(32)}` };
    const answers: Array<string | undefined> = [];
    for (let i = 0; i < 20; i++) answers.push((await verify(junk)).code);
    expect(answers.filter((c) => c === 'BAD_PROOF')).toHaveLength(3);
    expect(answers.filter((c) => c === 'CHALLENGE_USED')).toHaveLength(17);
    expect((await verify(good)).status).toBe(200);
  });

  it('keeps serving holders while a flood without work fills the free lane', async () => {
    await withinOneMinute(30);
    await clearCounters();
    const flood = await Promise.all(Array.from({ length: 200 }, () => askChallenge(gateId)));
    expect(flood.filter((r) => r.status === 201).length).toBeLessThanOrEqual(120);
    expect(flood.some((r) => r.code === 'ADMISSION_REQUIRED')).toBe(true);
    expect((await askChallenge(gateId)).code).toBe('ADMISSION_REQUIRED');
    // Five real holders at once, during the flood.
    const holders = await Promise.all(Array.from({ length: 5 }, () => challenge()));
    expect(holders.map((h) => h.status)).toEqual([201, 201, 201, 201, 201]);
    expect((await verify(await loginBody(members[4]!, holders[0]!.data))).status).toBe(200);
  });

  it('accepts each solved puzzle once, and only for its purpose and time', async () => {
    const refused = await askChallenge(gateId);
    const puzzle = refused.envelope!.error!.admission as AdmissionPuzzle;
    expect(puzzle.scope).toBe(`challenge:${gateId}`);
    const work = await solveAdmission(puzzle);
    expect((await askChallenge(gateId, work)).status).toBe(201);
    expect((await askChallenge(gateId, work)).code).toBe('ADMISSION_REQUIRED');
    for (const bad of [
      await solveAdmission({ ...puzzle, scope: 'demo' }),
      await solveAdmission({ ...puzzle, window: puzzle.window - 10 }),
      await solveAdmission({ ...puzzle, window: puzzle.window + 10 }),
      { window: puzzle.window, nonce: '00' }
    ]) {
      expect((await askChallenge(gateId, bad)).code).toBe('ADMISSION_REQUIRED');
    }
    expect((await askChallenge(gateId, { window: puzzle.window, nonce: 'not hex' })).code).toBe('INVALID_REQUEST');
  });

  it('still bounds the paid lane', async () => {
    await clearCounters();
    const window = Math.floor(Date.now() / 60_000);
    for (const w of [window, window + 1]) {
      await (await sql('INSERT INTO rate_counters (bucket, count, expires_at) VALUES (?1, 480, ?2)', `paid:challenge:${gateId}:${w}`, (w + 2) * 60)).run();
      await (await sql('INSERT INTO rate_counters (bucket, count, expires_at) VALUES (?1, 120, ?2)', `free:challenge:${gateId}:${w}`, (w + 2) * 60)).run();
    }
    expect((await challenge()).code).toBe('RATE_LIMITED');
    await clearCounters();
  });
});

describe('invitations', () => {
  let gate: Hex;
  const invite = async (to = gate) => (await admin<{ invites: string[] }>('POST', '/invites', { gateId: to, count: 1 })).data.invites[0]!;
  const enrol = (token: string, commitment: string) => stack.call('POST', '/v1/enrollments', { body: { invite: token, commitment } });
  const used = async (token: string) => (await (await sql('SELECT used_at FROM issuer_invites WHERE invite_hash = ?1', sha256(token))).first<{ used_at: number | null }>())!.used_at;
  const size = (of = gate) => count('SELECT COUNT(*) AS n FROM issuer_members WHERE gate_id = ?1', of);

  beforeAll(async () => {
    gate = await newGate('invitations', [commitmentString()]);
  });

  it('refuses unknown and expired invitations', async () => {
    expect((await enrol(Buffer.from(hex(32), 'hex').toString('base64url'), commitmentString())).code).toBe('INVITE_INVALID');
    const token = await invite();
    await (await sql('UPDATE issuer_invites SET expires_at = 1 WHERE invite_hash = ?1', sha256(token))).run();
    expect((await enrol(token, commitmentString())).code).toBe('INVITE_INVALID');
    expect(await size()).toBe(1);
  });

  it('keeps an invitation whose member could not be written, and a retry then succeeds once', async () => {
    const token = await invite();
    const commitment = commitmentString();
    const before = await size();
    await (await sql(`CREATE TRIGGER refuse_members BEFORE INSERT ON issuer_members BEGIN SELECT RAISE(ABORT, 'disk full'); END`)).run();
    try {
      expect((await enrol(token, commitment)).status).toBe(500);
      expect(await used(token)).toBeNull();
      expect(await size()).toBe(before);
    } finally {
      await (await sql('DROP TRIGGER refuse_members')).run();
    }
    expect((await enrol(token, commitment)).status).toBe(201);
    expect((await enrol(token, commitment)).status).toBe(201);
    expect(await size()).toBe(before + 1);
    expect((await enrol(token, commitmentString())).code).toBe('INVITE_INVALID');
    expect(await size()).toBe(before + 1);
  });

  it('does not spend an invitation on a credential already in the group', async () => {
    const commitment = commitmentString();
    expect((await enrol(await invite(), commitment)).status).toBe(201);
    const second = await invite();
    expect((await enrol(second, commitment)).code).toBe('ALREADY_ENROLLED');
    expect(await used(second)).toBeNull();
    expect((await enrol(second, commitmentString())).status).toBe(201);
  });

  it('admits one of many concurrent requests with one invitation', async () => {
    const token = await invite();
    const before = await size();
    const results = await Promise.all(Array.from({ length: 8 }, () => enrol(token, commitmentString())));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.code === 'INVITE_INVALID')).toHaveLength(7);
    expect(await size()).toBe(before + 1);
    const same = await invite();
    const commitment = commitmentString();
    const repeats = await Promise.all(Array.from({ length: 6 }, () => enrol(same, commitment)));
    expect(repeats.every((r) => r.status === 201)).toBe(true);
    expect(await size()).toBe(before + 2);
  });

  it('refuses to fill a group past its limit, keeping the invitation', async () => {
    const full = await newGate('full-group', [commitmentString()]);
    await (await sql(
      `INSERT INTO issuer_members (gate_id, position, commitment)
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2 - 1) SELECT ?1, i, 'filler-' || i FROM n`,
      full, MAX_MEMBERS
    )).run();
    const token = await invite(full);
    expect((await enrol(token, commitmentString())).code).toBe('GATE_FULL');
    expect(await used(token)).toBeNull();
    expect(await size(full)).toBe(MAX_MEMBERS);
  });
});

describe('demo capacity', () => {
  const sessionBody = () => ({ commitment: commitmentString(), tokenHash: sha256(hex(32)) });
  const create = async (extra: Record<string, unknown> = {}) => {
    const body = { ...sessionBody(), ...extra };
    const first = await stack.call<{ gateId: Hex }>('POST', '/v1/demo/sessions', { body });
    const puzzle = first.envelope?.error?.admission;
    return puzzle ? stack.call<{ gateId: Hex }>('POST', '/v1/demo/sessions', { body: { ...body, work: await solveAdmission(puzzle) } }) : first;
  };
  const passes = async (n: number) => (await admin<{ passes: string[] }>('POST', '/demo-passes', { count: n, ttlHours: 1 })).data.passes;
  const exhaustPublic = async () => {
    const day = Math.floor(Date.now() / 86_400_000);
    for (const d of [day, day + 1]) await (await sql('INSERT OR REPLACE INTO rate_counters (bucket, count, expires_at) VALUES (?1, 200, ?2)', `demo-day:${d}`, (d + 2) * 86_400)).run();
  };

  it('issues passes only to the operator and stores only their hashes', async () => {
    expect((await stack.call('POST', '/v1/issuer/demo-passes', { body: { count: 1, ttlHours: 1 } })).status).toBe(401);
    expect((await stack.call('POST', '/v1/issuer/demo-passes', { body: { count: 1, ttlHours: 1 }, token: hex(32) })).status).toBe(401);
    expect((await admin('POST', '/demo-passes', { count: 500, ttlHours: 1 })).code).toBe('INVALID_REQUEST');
    const [pass] = await passes(1);
    const dump = JSON.stringify((await (await sql('SELECT * FROM demo_passes')).all()).results);
    expect(dump).not.toContain(pass);
    expect(dump).toContain(sha256(pass!));
  });

  it('returns the same session when a request is repeated after a lost answer', async () => {
    await clearCounters();
    const [pass] = await passes(1);
    const body = { ...sessionBody(), pass };
    const first = await stack.call<{ sessionId: string }>('POST', '/v1/demo/sessions', { body });
    const again = await stack.call<{ sessionId: string }>('POST', '/v1/demo/sessions', { body });
    expect([first.status, again.status]).toEqual([202, 202]);
    expect(again.data.sessionId).toBe(first.data.sessionId);
    // Another credential cannot use the spent pass.
    expect((await create({ pass })).code).toBe('PASS_INVALID');
    await stack.drain();
  });

  it('keeps reserved places open when the public quota is used up', async () => {
    await clearCounters();
    await exhaustPublic();
    expect((await create()).code).toBe('RATE_LIMITED');
    const [pass] = await passes(1);
    // A pass needs no proof of work and is not counted against the public lane.
    expect((await stack.call('POST', '/v1/demo/sessions', { body: { ...sessionBody(), pass } })).status).toBe(202);
    await stack.drain();
  });

  it('refuses a replayed, expired, unknown or malformed pass', async () => {
    const [used, expired] = await passes(2);
    expect((await create({ pass: used })).status).toBe(202);
    expect((await create({ pass: used })).code).toBe('PASS_INVALID');
    await (await sql('UPDATE demo_passes SET expires_at = 1 WHERE pass_hash = ?1', sha256(expired!))).run();
    expect((await create({ pass: expired })).code).toBe('PASS_INVALID');
    expect((await create({ pass: 'A'.repeat(43) })).code).toBe('PASS_INVALID');
    expect((await create({ pass: 'short' })).code).toBe('INVALID_REQUEST');
    await stack.drain();
  });

  it('gives one session to one pass, however many requests carry it', async () => {
    const [pass] = await passes(1);
    const before = await count('SELECT COUNT(*) AS n FROM demo_sessions');
    const results = await Promise.all(Array.from({ length: 6 }, () => create({ pass })));
    expect(results.filter((r) => r.status === 202)).toHaveLength(1);
    expect(results.filter((r) => r.code === 'PASS_INVALID')).toHaveLength(5);
    expect(await count('SELECT COUNT(*) AS n FROM demo_sessions')).toBe(before + 1);
    await stack.drain();
  });

  it('keeps part of the relayer budget that the public lane cannot spend', async () => {
    await clearCounters();
    const budget = 10n ** 18n;
    // Leaves 0.008: above what members and one reserved session need, below the public floor.
    await (await sql(`UPDATE operations SET spent_wei = CASE WHEN rowid = (SELECT MIN(rowid) FROM operations) THEN ?1 ELSE '0' END`, (budget - 8n * 10n ** 15n).toString())).run();
    expect((await create()).code).toBe('BUDGET_EXHAUSTED');
    const [pass] = await passes(1);
    expect((await create({ pass })).status).toBe(202);
    // Below the members' own floor nothing creates a session, and the pass is not spent.
    await (await sql(`UPDATE operations SET spent_wei = ?1 WHERE rowid = (SELECT MIN(rowid) FROM operations)`, (budget - 10n ** 15n).toString())).run();
    const [kept] = await passes(1);
    expect((await create({ pass: kept })).code).toBe('BUDGET_EXHAUSTED');
    expect((await (await sql('SELECT used_at FROM demo_passes WHERE pass_hash = ?1', sha256(kept!))).first<{ used_at: number | null }>())!.used_at).toBeNull();
    await (await sql(`UPDATE operations SET spent_wei = '0'`)).run();
    await stack.drain();
  });

  it('limits how many redemptions one practice gate can send', async () => {
    await clearCounters();
    const [pass] = await passes(1);
    const session = await create({ pass });
    await stack.drain();
    const practice = session.data.gateId;
    for (let i = 0; i < 5; i++) {
      await (await sql(
        `INSERT INTO operations (id, seq, kind, gate_id, status, created_at, updated_at) VALUES (?1, (SELECT MAX(seq) + 1 FROM operations), 'redeem', ?2, 'rejected', 0, 0)`,
        hex(16), practice
      )).run();
    }
    const view = (await stack.call<GateView>('GET', `/v1/gates/${practice}`)).data;
    const attempt = await stack.call('POST', '/v1/redemptions', {
      body: { gateId: practice, actionId: view.actions[0]!.id, epoch: view.epoch, nullifier: '5', ticketCommitment: `0x${hex(32)}`, points: Array(8).fill('1'), statusHash: sha256('s') }
    });
    expect(attempt.code).toBe('CAPACITY_REACHED');
  });
});
