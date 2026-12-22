// The acceptance matrix from docs/PRD.md §14, each row tied to the recorded checks that show it.
// A row is "shown" only if every named check is present in the evidence and passed.
const test = (name) => ({ test: name });
const step = (journey, name) => ({ journey, name });

export const ACCEPTANCE = [
  ['CR-01', 'A member with a fresh challenge gets a capability', [test('grants access once per challenge'), step('saesame.e2e.demo', 'Prove you are a member')]],
  ['CR-02', 'A non-member or manipulated proof gets nothing', [test('refuses a non-member before proving'), test('rejects tampered points'), step('saesame.e2e.demo', 'not a member')]],
  ['CR-03', 'The old epoch is rejected after revocation', [test('testOldEpochAndOldRootProofsRejected'), step('saesame.e2e.demo', 'Use the old access again')]],
  ['CR-04', 'Ten concurrent uses of one challenge succeed exactly once', [test('grants access once per challenge')]],
  ['CR-05', 'Replay across gates or domains is rejected', [test('rejects tampered points and any change to the bound context'), test('rejects bad challenges, audiences and proofs')]],
  ['CR-06', 'A changed ticket, chain or gate is rejected', [test('testAlteredTicketRejected'), test('rejects a mutated ticket')]],
  ['CR-07', 'A dropped tunnel fails closed with no direct request', [test('blocks when the tunnel drops mid-session'), step('saesame.e2e.demo', 'Disconnect Nym')]],
  ['CR-08', 'A direct request injected into a protected path is caught', [{ bypass: true }]],
  ['CR-09', 'Three or more BNB-related flows measured through the mixnet', [{ benchmark: true }]],
  ['CR-10', 'Wallet traffic is not claimed as protected', [], 'No holder wallet exists in the product; the relayer pays gas. Extensions are listed as outside the page policy.'],
  ['CR-11', 'Concurrent root changes cannot fork', [test('invariant_epochMonotonic'), test('testAdvanceRequiresIssuerAndCurrentExpectation')]],
  ['CR-12', 'Expired or out-of-scope capabilities are rejected', [test('refuses an expired, foreign, wrong-audience or outdated capability'), test('limits a capability to the resources of its audience')]],
  ['CR-13', 'A nullifier race spends exactly once', [test('two competing submissions of one proof spend once'), test('redeems once even under concurrent submission')]],
  ['CR-14', 'No secrets, proofs or member linkage are stored', [test('purges proof material and keeps no member linkage'), test('reports health without exposing secrets'), test('stores nothing of the holder randomness')]],
  ['CR-15', 'Timeouts and packet loss never fall back', [test('times out a hung request'), test('does not retry or fall back')], 'Observed once for real: a gateway carried no traffic and every request was refused (nym-failure-observed.json).'],
  ['CR-16', 'A separate host installs the package and works', [{ external: true }, step('saesame.e2e.consumer', 'prove membership and read protected content')], 'Installed from the npm registry by a first-party application; no third party has integrated it.'],
  ['CR-17', 'Re-proving after a root change keeps the same nullifier', [test('the same credential keeps its nullifier and stays spent'), test('testSpentStaysSpentAfterRootRotation')]],
  ['CR-18', 'Revoked or old-root redemption proofs are rejected by the contract', [test('testOldEpochAndOldRootProofsRejected'), test('revoked member cannot prove against the new group')]],
  ['CR-19', 'A copied proof yields at most the original ticket', [test('gives a copied proof neither the status nor a second ticket'), test('rejects a mutated ticket')]],
  ['CR-20', 'Every holder downloads identical group bytes', [test('serves every holder the same snapshot bytes'), test('rebuilds the anchored root from the whole group')]],
  ['CR-21', 'A wrong or oversized snapshot fails closed', [test('fails closed on wrong, truncated, oversized or re-encoded bytes')]],
  ['CR-22', 'Direct fetch, redirect or injection gets no protected bytes', [{ bypass: true }]],
  ['CR-23', 'Stolen expired, wrong-audience or stale capabilities are rejected', [test('refuses an expired, foreign, wrong-audience or outdated capability')], 'A stolen capability that is still valid works until it expires, five minutes at most.'],
  ['CR-24', 'A lost or competing relay is reconciled without a second ticket', [test('recovers a broadcast that was lost'), test('redeems once even under concurrent submission')]],
  ['CR-25', 'Evidence can be verified independently', [], 'Run pnpm evidence:verify: hashes, the benchmark summary, contract code and every transaction are re-derived.'],
  ['CR-26', 'Re-enrolment limits are disclosed', [], 'One-use is per credential, not per person. An issuer who admits someone twice gives them two tickets.']
];

export function evaluate({ tests, journeys, bypass, benchmark, external }) {
  const names = (tests?.suites ?? []).flatMap((s) => s.tests);
  const holds = (ref) => {
    if (ref.test) {
      const found = names.filter((t) => t.name.includes(ref.test));
      return { label: ref.test, ok: found.length > 0 && found.every((t) => t.status === 'passed') };
    }
    if (ref.journey) {
      const journey = journeys.find((j) => j.kind === ref.journey);
      return { label: `live: ${ref.name}`, ok: journey?.steps.some((s) => s.name.includes(ref.name) && s.ok) ?? false };
    }
    if (ref.bypass) return { label: 'browser bypass test', ok: bypass?.status === 'passed' };
    if (ref.benchmark) return { label: 'routing benchmark', ok: benchmark?.status === 'passed' };
    return { label: 'external SDK install', ok: external?.status === 'passed' };
  };
  return ACCEPTANCE.map(([id, requirement, refs, note]) => {
    const checks = refs.map(holds);
    return { id, requirement, checks, note: note ?? null, state: !checks.length ? 'by-design' : checks.every((c) => c.ok) ? 'shown' : 'not-shown' };
  });
}
