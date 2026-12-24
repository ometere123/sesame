// Guided demo sessions: two visitors, real proofs, real contracts on a local chain. What one does
// must not reach the other, and none of it may need the admin token.
import type { Hex } from 'viem';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commitmentOf, newHolderSecret, proveMembership, verifySnapshot } from '../../packages/proofs/src/index.ts';
import { loginMessage, loginScope, redeemMessage, redeemScope, solveAdmission, type ChallengeView, type GateView, type GrantView } from '../../packages/types/src/index.ts';
import { ARTIFACTS } from './support/chain.ts';
import { APP, CONSUMER, hex, sha256, startStack, type Stack } from './support/stack.ts';

interface Created { sessionId: string; gateId: Hex; actionId: Hex; expiresAt: number }
interface Status { stage: string; operations: Array<{ kind: string; status: string; txHash?: string }> }

let stack: Stack;

beforeAll(async () => {
  stack = await startStack(8955);
});
afterAll(async () => {
  await stack?.stop();
});

/** What a visitor's browser does: ask, do the work the service asks for, ask again. */
async function createSession(body: Record<string, unknown>) {
  const first = await stack.call<Created>('POST', '/v1/demo/sessions', { body });
  const puzzle = first.envelope?.error?.admission;
  if (first.code !== 'ADMISSION_REQUIRED' || !puzzle) return first;
  return stack.call<Created>('POST', '/v1/demo/sessions', { body: { ...body, work: await solveAdmission(puzzle) } });
}

async function start() {
  const secret = newHolderSecret();
  const token = hex(32);
  const created = await createSession({ commitment: commitmentOf(secret).toString(), tokenHash: sha256(token) });
  expect(created.status).toBe(202);
  return { secret, token, ...created.data };
}
type Visitor = Awaited<ReturnType<typeof start>>;

const status = async (v: Visitor) => (await stack.call<Status>('GET', `/v1/demo/sessions/${v.sessionId}`, { token: v.token })).data;
const gateView = async (v: Visitor) => (await stack.call<GateView>('GET', `/v1/gates/${v.gateId}`)).data;

async function group(v: Visitor, gate: GateView) {
  const response = await stack.call('GET', `/v1/gates/${v.gateId}/snapshots/${gate.epoch}`);
  return verifySnapshot(response.text, { registry: stack.chain.registry, gateId: v.gateId, epoch: gate.epoch, root: BigInt(gate.root), snapshotHash: gate.snapshotHash });
}

async function login(v: Visitor, audience: string = APP) {
  const gate = await gateView(v);
  const issued = (await stack.call<ChallengeView>('POST', '/v1/challenges', { body: { gateId: v.gateId, audience, purpose: 'login', protocol: 2 } })).data;
  const tree = (await group(v, gate)).group;
  const holderNonce: Hex = `0x${hex(32)}`;
  const context = { chainId: 97, registry: stack.chain.registry, gateId: v.gateId, epoch: gate.epoch, root: tree.root, challengeId: issued.challengeId, nonce: issued.nonce, holderNonce, audience, expiresAt: issued.expiresAt };
  const proof = await proveMembership({ secret: v.secret, group: tree, scope: loginScope(context), message: loginMessage(context), artifacts: ARTIFACTS });
  return stack.call<GrantView>('POST', '/v1/verify', { body: { gateId: v.gateId, challengeId: issued.challengeId, nonce: issued.nonce, holderNonce, audience, proof } });
}

async function redeem(v: Visitor) {
  const gate = await gateView(v);
  const tree = (await group(v, gate)).group;
  const statusToken = hex(32);
  const ticketCommitment: Hex = `0x${sha256(statusToken + 'ticket')}`;
  const context = { chainId: 97, actionGate: stack.chain.actionGate, gateId: v.gateId, actionId: v.actionId, epoch: gate.epoch, root: tree.root, ticketCommitment, deadline: gate.actions[0]!.deadline };
  const proof = await proveMembership({ secret: v.secret, group: tree, scope: redeemScope(context), message: redeemMessage(context), artifacts: ARTIFACTS });
  return stack.call<{ operationId: string }>('POST', '/v1/redemptions', {
    body: { gateId: v.gateId, actionId: v.actionId, epoch: gate.epoch, nullifier: proof.nullifier, ticketCommitment, points: proof.points, statusHash: sha256(statusToken) }
  });
}

describe('guided demo sessions', () => {
  let first: Visitor;
  let second: Visitor;
  let secondGrant: GrantView;

  it('gives each visitor a separate gate that becomes ready on chain', async () => {
    first = await start();
    second = await start();
    expect(first.gateId).not.toBe(second.gateId);
    await stack.drain();
    for (const visitor of [first, second]) {
      const view = await status(visitor);
      expect(view.stage).toBe('ready');
      expect(view.operations.map((o) => o.kind)).toEqual(['create_gate', 'register_action']);
    }
    const tree = await group(first, await gateView(first));
    expect(tree.group.members).toHaveLength(20);
  });

  it('keeps a session to the holder of its token', async () => {
    expect((await stack.call('GET', `/v1/demo/sessions/${first.sessionId}`, { token: second.token })).status).toBe(404);
    expect((await stack.call('GET', `/v1/demo/sessions/${first.sessionId}`)).status).toBe(401);
    expect((await stack.call('POST', `/v1/demo/sessions/${first.sessionId}/revoke`, { body: {}, token: second.token })).status).toBe(404);
    // Demo gates are not the issuer's gates, and the admin routes stay closed.
    const listed = await stack.call<{ gates: unknown[]; demoSessions: number }>('GET', '/v1/issuer/gates', { token: stack.adminToken });
    expect(listed.data).toMatchObject({ gates: [], demoSessions: 2 });
    expect((await stack.call('GET', '/v1/issuer/gates', { token: first.token })).status).toBe(401);
  });

  it('lets a visitor prove, read and redeem once', async () => {
    const grant = await login(first);
    expect(grant.status).toBe(200);
    const page = await stack.call<{ title: string; body: string }>('GET', '/v1/resources/field-notes', { token: grant.data.capability });
    expect(page.data.title).toBe('Field notes for members');
    expect(page.data.body).not.toContain(page.data.title);
    expect(page.data.body).toContain('You are reading this');
    expect((await redeem(first)).status).toBe(202);
    await stack.drain();
    expect((await redeem(first)).code).toBe('NULLIFIER_USED');
    secondGrant = (await login(second)).data;
  });

  it('grants the library publications to the library application only', async () => {
    const forApp = (await login(second)).data;
    expect(forApp.resources.map((r) => r.id)).toEqual(['field-notes']);
    expect((await stack.call('GET', '/v1/resources/tide-line', { token: forApp.capability })).code).toBe('FORBIDDEN');
    const forLibrary = (await login(second, CONSUMER)).data;
    expect(forLibrary.resources.map((r) => r.id)).toEqual(['field-notes', 'hedgerow-year', 'tide-line', 'night-walking']);
    const page = await stack.call<{ body: string }>('GET', '/v1/resources/tide-line', { token: forLibrary.capability });
    expect(page.data.body).toContain('## Where to stand');
    // The public policy names the publications; it never carries their text.
    const policy = (await stack.call('GET', `/v1/gates/${second.gateId}`)).text;
    expect(policy).toContain('Reading the tide line');
    expect(policy).not.toContain('Where to stand');
  });

  it('revokes only the caller, leaving the other visitor untouched', async () => {
    const grant = (await login(first)).data;
    expect((await stack.call('POST', `/v1/demo/sessions/${first.sessionId}/revoke`, { body: {}, token: first.token })).status).toBe(202);
    await stack.drain();
    expect((await status(first)).stage).toBe('revoked');
    expect((await stack.call('GET', '/v1/resources/field-notes', { token: grant.capability })).code).toBe('STALE_ROOT');
    await expect(login(first)).rejects.toMatchObject({ code: 'REVOKED' });
    expect((await stack.call('POST', `/v1/demo/sessions/${first.sessionId}/revoke`, { body: {}, token: first.token })).status).toBe(404);

    expect((await status(second)).stage).toBe('ready');
    expect((await stack.call('GET', '/v1/resources/field-notes', { token: secondGrant.capability })).status).toBe(200);
  });

  it('stops creating sessions before the relayer budget runs out, and limits the rate', async () => {
    const body = () => ({ commitment: commitmentOf(newHolderSecret()).toString(), tokenHash: sha256(hex(32)) });
    const database = await stack.db();
    // The minute's allowance already used, in this window and the next: proof of work takes long
    // enough that making the requests one by one could straddle the boundary.
    const minute = Math.floor(Date.now() / 60_000);
    for (const window of [minute, minute + 1]) {
      await database.prepare('INSERT OR REPLACE INTO rate_counters (bucket, count, expires_at) VALUES (?1, 10, ?2)').bind(`paid:demo:${window}`, (window + 2) * 60).run();
    }
    expect((await createSession(body())).code).toBe('RATE_LIMITED');
    await stack.drain();
    await database.prepare(`DELETE FROM rate_counters`).run();
    await database.prepare(`UPDATE operations SET spent_wei = '999900000000000000' WHERE id = (SELECT id FROM operations LIMIT 1)`).run();
    expect((await createSession(body())).code).toBe('BUDGET_EXHAUSTED');
  });

  it('runs several visitors’ transactions at once, in order within each gate', async () => {
    const database = await stack.db();
    await database.prepare('DELETE FROM rate_counters').run();
    await database.prepare(`UPDATE operations SET spent_wei = '0'`).run();
    const evm = (method: string, params: unknown[]) => stack.chain.publicClient.request({ method: method as never, params: params as never });
    await evm('evm_setAutomine', [false]);
    try {
      const visitors = [await start(), await start(), await start()];
      let inFlight: Array<{ gate_id: string; tx_nonce: number; kind: string }> = [];
      for (let i = 0; i < 100 && inFlight.length < 6; i++) {
        await status(visitors[0]!);
        await new Promise((resolve) => setTimeout(resolve, 100));
        inFlight = (await database.prepare(`SELECT gate_id, tx_nonce, kind FROM operations WHERE status IN ('submitted','reconciling')`).all<{ gate_id: string; tx_nonce: number; kind: string }>()).results;
      }
      // Every gate and its action are pending together, each action right behind its gate.
      expect(inFlight).toHaveLength(6);
      expect(new Set(inFlight.map((o) => o.gate_id)).size).toBe(3);
      expect(new Set(inFlight.map((o) => o.tx_nonce)).size).toBe(6);
      for (const gate of new Set(inFlight.map((o) => o.gate_id))) {
        const nonce = (kind: string) => inFlight.find((o) => o.gate_id === gate && o.kind === kind)!.tx_nonce;
        expect(nonce('register_action')).toBeGreaterThan(nonce('create_gate'));
      }
      await evm('evm_setAutomine', [true]);
      await stack.drain();
      for (const visitor of visitors) expect((await status(visitor)).stage).toBe('ready');
    } finally {
      await evm('evm_setAutomine', [true]);
    }
  });

  it('removes expired sessions from the database after a week', async () => {
    const database = await stack.db();
    await database.prepare('UPDATE demo_sessions SET expires_at = 1').run();
    await database.prepare(`UPDATE job_runs SET last_started = 0 WHERE name = 'cleanup'`).run();
    const ran = await stack.call<{ detail: string }>('POST', '/v1/internal/jobs/cleanup', { token: stack.schedulerToken });
    expect(ran.data.detail).toMatch(/demos=[1-9]/);
    expect((await stack.call('GET', `/v1/demo/sessions/${second.sessionId}`, { token: second.token })).status).toBe(404);
  });
});
