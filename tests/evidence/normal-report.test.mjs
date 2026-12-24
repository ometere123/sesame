// What may enter the evidence from a report somebody downloaded, and what may not.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { rawIpAddresses } from '../../scripts/evidence-lib.mjs';
import { belongs, cleanReport } from '../../scripts/normal-report.mjs';

const { contracts } = JSON.parse(readFileSync('deployments/bsc-testnet.json', 'utf8'));
const now = Date.parse('2026-12-24T12:00:00Z');
const gateId = `0x${'ab'.repeat(32)}`;
const hash = (n) => `0x${String(n).repeat(64)}`;
const steps = ['connect', 'session', 'prove', 'read', 'redeem', 'replay', 'outsider', 'revoke', 'after', 'direct', 'disconnect'];
const report = (over = {}) => ({
  kind: 'saesame.demo.session',
  generatedAt: '2026-12-24T11:22:33.000Z',
  site: 'https://saesame.vercel.app',
  network: 'BNB Smart Chain testnet (97)',
  contracts: { registry: contracts.GateRegistry.address, actionGate: contracts.ActionGate.address },
  gateId,
  steps: steps.map((step) => ({ step, title: 'x', ok: true, ms: 100, detail: 'my address is 81.2.69.142' })),
  transactions: [{ kind: 'create_gate', txHash: hash(1), status: 'confirmed' }],
  protectedRequests: [{ flow: 'F2', label: 'seen from 81.2.69.142', outcome: 'done', ms: 5 }, { flow: 'F5', label: '', outcome: 'failed', ms: 6 }],
  note: '2001:db8::1',
  ...over
});

test('a real report is reduced to known fields, a day and no address', () => {
  const clean = cleanReport(report(), contracts, now);
  const text = JSON.stringify(clean);
  assert.equal(clean.recordedOn, '2026-12-24');
  assert.ok(!text.includes('11:22'));
  assert.ok(!text.includes('81.2') && !text.includes('2001:db8'));
  assert.deepEqual(rawIpAddresses(text), []);
  assert.deepEqual(clean.requests, [{ flow: 'F2', ok: true, ms: 5 }, { flow: 'F5', ok: false, ms: 6 }]);
});

test('a step that did not pass stays that way', () => {
  const failed = report({ steps: steps.map((step, i) => ({ step, ok: i === 3 ? false : i === 4 ? null : 'yes', code: '<b>', ms: -1 })) });
  const clean = cleanReport(failed, contracts, now);
  assert.deepEqual(clean.steps.slice(2, 5), [{ step: 'prove', ok: null, ms: null, code: null }, { step: 'read', ok: false, ms: null, code: null }, { step: 'redeem', ok: null, ms: null, code: null }]);
});

for (const [name, over] of Object.entries({
  'another kind of file': { kind: 'x' },
  'a local copy': { site: 'http://localhost:3000' },
  'a date to come': { generatedAt: '2027-05-01T00:00:00Z' },
  'other contracts': { contracts: { registry: hash(2).slice(0, 42) } },
  'no group': { gateId: null },
  'missing steps': { steps: [] },
  'no transactions': { transactions: [] },
  'one transaction twice': { transactions: [{ kind: 'redeem', txHash: hash(1) }, { kind: 'redeem', txHash: hash(1) }] },
  'an unreadable transaction': { transactions: [{ kind: 'redeem', txHash: '0x1' }] }
})) test(`refuses ${name}`, () => assert.throws(() => cleanReport(report(over), contracts, now)));

test('a transaction counts only if it succeeded, for this group, on these contracts', () => {
  const log = { address: contracts.GateRegistry.address, topics: [hash(9), gateId] };
  assert.equal(belongs({ status: 'success', logs: [log] }, gateId, contracts), true);
  assert.equal(belongs({ status: 'reverted', logs: [log] }, gateId, contracts), false);
  assert.equal(belongs({ status: 'success', logs: [{ ...log, topics: [hash(9), hash(3)] }] }, gateId, contracts), false);
  assert.equal(belongs({ status: 'success', logs: [{ ...log, address: hash(4).slice(0, 42) }] }, gateId, contracts), false);
  assert.equal(belongs(null, gateId, contracts), false);
});
