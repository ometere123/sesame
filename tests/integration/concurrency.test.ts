// Publication and revocation under fixed interleavings, against the real Worker and contracts. The
// RPC proxy pauses the chain read in the middle of a publication, so each order below is exact.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commitmentOf, newHolderSecret, verifySnapshot } from '../../packages/proofs/src/index.ts';
import type { GateView } from '../../packages/types/src/index.ts';
import { APP, startStack, type Stack } from './support/stack.ts';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

let stack: Stack;

beforeAll(async () => {
  stack = await startStack(8956);
});
afterAll(async () => {
  stack?.rpcProxy.releaseAll();
  await stack?.stop();
});

const admin = <T>(method: string, path: string, body?: unknown) => stack.call<T>(method, `/v1/issuer${path}`, { body, token: stack.adminToken });
const commitmentString = () => commitmentOf(newHolderSecret()).toString();

async function newGate(name: string, members: string[]): Promise<Hex> {
  const created = await admin<{ gateId: Hex }>('POST', '/gates', {
    name,
    title: name,
    audiences: [APP],
    issuerStatement: 'Fictional members.',
    resources: [{ id: 'page', title: 'Page', audiences: [APP], body: 'text' }],
    actions: [],
    members
  });
  expect(created.status).toBe(202);
  await stack.drain();
  return created.data.gateId;
}

async function enrol(gateId: Hex, commitment = commitmentString()) {
  const invite = (await admin<{ invites: string[] }>('POST', '/invites', { gateId, count: 1 })).data.invites[0]!;
  expect((await stack.call('POST', '/v1/enrollments', { body: { invite, commitment } })).status).toBe(201);
  return commitment;
}

/** What a holder does: read the chain, fetch the snapshot, and check one against the other. */
async function publishedMembers(gateId: Hex): Promise<string[]> {
  const gate = (await stack.call<GateView>('GET', `/v1/gates/${gateId}`)).data;
  const text = (await stack.call('GET', `/v1/gates/${gateId}/snapshots/${gate.epoch}`)).text;
  const { snapshot } = verifySnapshot(text, { registry: stack.chain.registry, gateId, epoch: gate.epoch, root: BigInt(gate.root), snapshotHash: gate.snapshotHash });
  return snapshot.members;
}

const revokedInDatabase = async (gateId: Hex) =>
  (await (await stack.db()).prepare('SELECT commitment FROM issuer_members WHERE gate_id = ?1 AND revoked_epoch IS NOT NULL').bind(gateId).all<{ commitment: string }>()).results.map((r) => r.commitment);

const updatesOf = async (gateId: Hex) =>
  (await (await stack.db()).prepare(`SELECT status FROM operations WHERE gate_id = ?1 AND kind = 'advance_root' ORDER BY seq`).bind(gateId).all<{ status: string }>()).results.map((r) => r.status);

describe('membership updates under concurrency', () => {
  it('two publications cannot both be queued, and the stored snapshot stays the anchored one', async () => {
    const gateId = await newGate('race-publish', [commitmentString()]);
    await enrol(gateId);
    stack.rpcProxy.hold();
    const first = admin('POST', '/publish', { gateId });
    await stack.rpcProxy.waiting(1);
    const second = admin('POST', '/publish', { gateId });
    await stack.rpcProxy.waiting(2);
    stack.rpcProxy.releaseOne();
    const a = await first;
    // Someone enrols between the two, so the second would build different bytes.
    const late = await enrol(gateId);
    stack.rpcProxy.releaseAll();
    const b = await second;

    expect([a.status, b.status].sort()).toEqual([202, 409]);
    expect([a.code, b.code]).toContain('UPDATE_IN_PROGRESS');
    await stack.drain();
    expect(await updatesOf(gateId)).toEqual(['confirmed']);
    expect(await publishedMembers(gateId)).toHaveLength(2);
    // Nothing was lost: the late enrolment goes out with the next publication.
    expect((await admin('POST', '/publish', { gateId })).status).toBe(202);
    await stack.drain();
    expect(await publishedMembers(gateId)).toContain(late);
  });

  it('a revocation that loses to a publication changes nothing, and succeeds when retried', async () => {
    const victim = commitmentString();
    const gateId = await newGate('race-revoke', [victim, commitmentString()]);
    await enrol(gateId);
    stack.rpcProxy.hold();
    const publish = admin('POST', '/publish', { gateId });
    await stack.rpcProxy.waiting(1);
    const revoke = admin('POST', '/revocations', { gateId, commitments: [victim] });
    await stack.rpcProxy.waiting(2);
    stack.rpcProxy.releaseOne();
    expect((await publish).status).toBe(202);
    stack.rpcProxy.releaseAll();
    expect((await revoke).code).toBe('UPDATE_IN_PROGRESS');
    // All or nothing: not marked revoked while the chain still admits them.
    expect(await revokedInDatabase(gateId)).toEqual([]);
    await stack.drain();
    expect((await admin('POST', '/revocations', { gateId, commitments: [victim] })).status).toBe(202);
    await stack.drain();
    expect(await publishedMembers(gateId)).not.toContain(victim);
    expect(await revokedInDatabase(gateId)).toEqual([victim]);
  });

  it('two concurrent revocations: one goes through, the other is retryable, both end up enforced', async () => {
    const [one, two] = [commitmentString(), commitmentString()];
    const gateId = await newGate('race-revoke-two', [one, two, commitmentString()]);
    stack.rpcProxy.hold();
    const requests = [one, two].map((commitment) => admin('POST', '/revocations', { gateId, commitments: [commitment] }));
    await stack.rpcProxy.waiting(2);
    stack.rpcProxy.releaseAll();
    const results = await Promise.all(requests);
    expect(results.map((r) => r.status).sort()).toEqual([202, 409]);
    const loser = results[0]!.status === 409 ? one : two;
    expect(await revokedInDatabase(gateId)).not.toContain(loser);
    await stack.drain();
    expect((await admin('POST', '/revocations', { gateId, commitments: [loser] })).status).toBe(202);
    await stack.drain();
    const members = await publishedMembers(gateId);
    expect(members).not.toContain(one);
    expect(members).not.toContain(two);
  });

  it('two creations of one gate name leave one intact gate', async () => {
    const make = (member: string) =>
      admin<{ gateId: Hex }>('POST', '/gates', {
        name: 'race-create', title: 'race', audiences: [APP], issuerStatement: 'Fictional members.',
        resources: [{ id: 'page', title: 'Page', audiences: [APP], body: `text ${member.slice(0, 8)}` }],
        actions: [], members: [member]
      });
    const members = [commitmentString(), commitmentString()];
    const results = await Promise.all(members.map(make));
    expect(results.filter((r) => r.status === 202)).toHaveLength(1);
    const winner = results[0]!.status === 202 ? 0 : 1;
    await stack.drain();
    const gateId = results[winner]!.data.gateId;
    expect(await publishedMembers(gateId)).toEqual([members[winner]]);
    const row = await (await stack.db()).prepare('SELECT object_key, sha256 FROM resources WHERE gate_id = ?1').bind(gateId).first<{ object_key: string; sha256: string }>();
    const stored = await (await stack.mf.getR2Bucket('CONTENT')).get(row!.object_key);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(await stored!.text()));
    expect(Buffer.from(digest).toString('hex')).toBe(row!.sha256);
  });

  it('a failed transaction leaves the anchored snapshot in force, and publishing again recovers', async () => {
    const victim = commitmentString();
    const gateId = await newGate('failed-tx', [victim, commitmentString()]);
    const database = await stack.db();
    // The relayer is held back long enough to make the queued update one the contract will refuse.
    await database.prepare(`UPDATE relayer_lock SET holder = 'test', expires_at = 9999999999 WHERE id = 1`).run();
    expect((await admin('POST', '/revocations', { gateId, commitments: [victim] })).status).toBe(202);
    await database.prepare(`UPDATE operations SET payload = json_set(payload, '$.expectedEpoch', 7) WHERE gate_id = ?1 AND status = 'queued'`).bind(gateId).run();
    await database.prepare(`UPDATE relayer_lock SET holder = NULL, expires_at = 0 WHERE id = 1`).run();
    await stack.drain();
    expect(await updatesOf(gateId)).toEqual(['rejected']);
    // Holders still get the bytes that match the chain.
    expect(await publishedMembers(gateId)).toContain(victim);
    const unanchored = await database.prepare('SELECT COUNT(*) AS n FROM epochs WHERE gate_id = ?1 AND anchored_at IS NULL').bind(gateId).first<{ n: number }>();
    expect(unanchored?.n).toBe(1);
    const view = (await admin<{ unpublished: boolean }>('GET', `/gates/${gateId}`)).data;
    expect(view.unpublished).toBe(true);
    // The revocation is on record, so the next publication enforces it.
    expect((await admin('POST', '/publish', { gateId })).status).toBe(202);
    await stack.drain();
    expect(await publishedMembers(gateId)).not.toContain(victim);
  });

  it('duplicate queue messages and overlapping reconciliation send one transaction', async () => {
    const gateId = await newGate('duplicates', [commitmentString()]);
    await enrol(gateId);
    const relayer = privateKeyToAccount(stack.relayerKey).address;
    const sent = () => stack.chain.publicClient.getTransactionCount({ address: relayer });
    const before = await sent();
    const published = await admin<{ operationId: string }>('POST', '/publish', { gateId });
    const queue = await stack.mf.getQueueProducer<{ operationId: string }>('JOBS');
    await Promise.all(Array.from({ length: 8 }, () => queue.send({ operationId: published.data.operationId })));
    const database = await stack.db();
    await database.prepare(`UPDATE job_runs SET last_started = 0 WHERE name = 'reconcile'`).run();
    await Promise.all(Array.from({ length: 4 }, () => stack.call('POST', '/v1/internal/jobs/reconcile', { token: stack.schedulerToken })));
    await stack.drain();
    expect(await updatesOf(gateId)).toEqual(['confirmed']);
    expect(await sent()).toBe(before + 1);
    expect(await publishedMembers(gateId)).toHaveLength(2);
  });
});
