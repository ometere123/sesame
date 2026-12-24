// What of a downloaded demo report may enter the evidence. Everything is checked or left out: only
// known fields are copied, nothing in free text, and no time finer than the day.
const STEPS = ['connect', 'session', 'prove', 'read', 'redeem', 'replay', 'outsider', 'revoke', 'after', 'direct', 'disconnect'];
const KINDS = ['create_gate', 'register_action', 'redeem', 'advance_root'];
const HASH = /^0x[0-9a-f]{64}$/;
const CODE = /^[A-Z_]{2,40}$/;
const FLOW = /^F[1-6]$/;
const time = (ms) => (Number.isInteger(ms) && ms >= 0 && ms < 3_600_000 ? ms : null);

/**
 * @param {any} report
 * @param {Record<string, { address: string }>} contracts
 * @param {number} [now]
 * @returns {{ site: string, recordedOn: string, gateId: string, steps: Array<{ step: string, ok: boolean | null, ms: number | null, code: string | null }>, transactions: Array<{ kind: string, txHash: string }>, requests: Array<{ flow: string, ok: boolean, ms: number | null }> }}
 */
export function cleanReport(report, contracts, now = Date.now()) {
  const need = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  need(report?.kind === 'saesame.demo.session', 'This is not a demo report.');
  need(/^https:\/\//.test(report.site ?? ''), 'The report is not from a hosted site.');
  const at = Date.parse(report.generatedAt);
  need(at > Date.parse('2026-12-01') && at <= now + 60_000, 'The report has no plausible date.');
  need(String(report.network).includes('(97)'), 'The report is not from BNB testnet.');
  const known = new Set(Object.values(contracts).map((c) => c.address.toLowerCase()));
  const named = Object.values(report.contracts ?? {}).filter((v) => typeof v === 'string');
  need(named.length > 0 && named.every((a) => known.has(a.toLowerCase())), 'The report names other contracts.');
  need(HASH.test(report.gateId ?? ''), 'The report holds no group, so nothing in it can be checked.');
  need(Array.isArray(report.steps) && report.steps.map((s) => s.step).join() === STEPS.join(), 'The steps are not the eleven of the demo.');
  need(Array.isArray(report.transactions) && report.transactions.length > 0 && report.transactions.length < 20, 'The report holds no transactions.');
  const transactions = report.transactions.map((t) => {
    need(KINDS.includes(t.kind) && HASH.test(t.txHash ?? ''), 'A transaction in the report cannot be read.');
    return { kind: t.kind, txHash: t.txHash };
  });
  need(new Set(transactions.map((t) => t.txHash)).size === transactions.length, 'A transaction is listed twice.');
  const steps = report.steps.map((s) => ({ step: s.step, ok: s.ok === true ? true : s.ok === false ? false : null, ms: time(s.ms), code: CODE.test(s.code ?? '') ? s.code : null }));
  const requests = (Array.isArray(report.protectedRequests) ? report.protectedRequests : []).slice(0, 500).filter((r) => FLOW.test(r.flow ?? '')).map((r) => ({ flow: r.flow, ok: r.outcome === 'done', ms: time(r.ms) }));
  return { site: new URL(report.site).origin, recordedOn: new Date(at).toISOString().slice(0, 10), gateId: report.gateId, steps, transactions, requests };
}

/** Whether a receipt belongs to this group on one of our contracts and succeeded. */
export function belongs(receipt, gateId, contracts) {
  const known = new Set([contracts.GateRegistry, contracts.ActionGate].map((c) => c.address.toLowerCase()));
  return receipt?.status === 'success' && receipt.logs.some((log) => known.has(log.address.toLowerCase()) && log.topics[1] === gateId);
}
