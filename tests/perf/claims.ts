/**
 * Times creating a group and claiming from it: the real Worker, its real queue and the real contracts
 * and proofs, on a local chain with BNB testnet's block time. The relayer's calls cross a stand-in
 * relay that adds the delay measured through Nym (see evidence/public/routing-benchmark.json), so
 * this compares two versions of the service. It is not a measurement of the live one.
 *
 *   tsx tests/perf/claims.ts [members...]      default: 1 10 25
 */
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { parseEther, type Hex } from 'viem';
import { buildGroup, commitmentOf, newHolderSecret, proveMembership } from '../../packages/proofs/src/index.ts';
import { actionIdFor, CHAIN_ID, redeemMessage, redeemScope } from '../../packages/types/src/index.ts';
import { actionGateAbi } from '../../packages/contracts/generated/index.ts';
import { ARTIFACTS } from '../integration/support/chain.ts';
import { APP, hex, sha256, relayStub, startStack } from '../integration/support/stack.ts';

/** Median of 30 chain reads through Nym, recorded 2026-12-22. */
const RELAY_MS = 700;
const BLOCK_SECONDS = '0.45';
const LANES = Number(process.env.RELAYERS ?? 1);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

async function measure(count: number, port: number) {
  const relayToken = hex(32);
  const relay = relayStub(relayToken, RELAY_MS);
  const extraKeys = Array.from({ length: LANES - 1 }, () => generatePrivateKey());
  const stack = await startStack(port, {
    chainArgs: ['--block-time', BLOCK_SECONDS, '--slots-in-an-epoch', '1'],
    chainReady: (url) => void (relay.state.chainUrl = url),
    outbound: { 'relay.saesame.test': relay.answer },
    bindings: { RELAYER_RPC_ROUTE: 'mixnet', RELAY_URL: 'https://relay.saesame.test/rpc', RELAY_TOKEN: relayToken, ...Object.fromEntries(extraKeys.map((key, i) => [`RELAYER_PRIVATE_KEY_${i + 2}`, key])) }
  });
  try {
    for (const key of extraKeys) {
      await stack.chain.publicClient.request({ method: 'anvil_setBalance' as never, params: [privateKeyToAccount(key).address, `0x${parseEther('5').toString(16)}`] as never });
    }
    const secrets = Array.from({ length: Math.max(count, 20) }, () => newHolderSecret());
    const members = secrets.map(commitmentOf);
    const database = await stack.db();
    const deadline = Math.floor(Date.now() / 1000) + 86_400;

    const startedAt = Date.now();
    const created = await stack.call<{ gateId: Hex }>('POST', '/v1/issuer/gates', {
      token: stack.adminToken,
      body: { name: 'perf', title: 'Perf', audiences: [APP], issuerStatement: 'Fictional members.', resources: [], actions: [{ name: 'ticket', title: 'Ticket', deadline, capacity: 1000 }], members: members.map(String) }
    });
    if (created.status !== 202) throw new Error(`create: ${created.code}`);
    const answeredMs = Date.now() - startedAt;
    const { gateId } = created.data;
    const settled = async (kind: string) => (await database.prepare(`SELECT COUNT(*) AS n FROM operations WHERE kind = '${kind}' AND status = 'confirmed'`).first<{ n: number }>())!.n > 0;
    while (!(await settled('create_gate'))) await sleep(50);
    const gateMs = Date.now() - startedAt;
    while (!(await settled('register_action'))) await sleep(50);
    const readyMs = Date.now() - startedAt;

    const actionId = actionIdFor('ticket');
    const group = buildGroup(members);
    const claims = [];
    for (const secret of secrets.slice(0, count)) {
      const ticketCommitment = `0x${hex(32)}` as Hex;
      const context = { chainId: CHAIN_ID, actionGate: stack.chain.actionGate, gateId, actionId, epoch: 1, root: group.root, ticketCommitment, deadline };
      const proof = await proveMembership({ secret, group, scope: redeemScope(context), message: redeemMessage(context), artifacts: ARTIFACTS });
      claims.push({ gateId, actionId, epoch: 1, nullifier: proof.nullifier, ticketCommitment, points: proof.points, statusHash: sha256(hex(32)) });
    }

    const relayCallsBefore = relay.state.calls.length;
    const claimedAt = Date.now();
    const accepted = await Promise.all(
      claims.map(async (body) => {
        const answer = await stack.call<{ operationId: string }>('POST', '/v1/redemptions', { body });
        if (answer.status !== 202) throw new Error(`claim: ${answer.code}`);
        return { id: answer.data.operationId, acceptedMs: Date.now() - claimedAt, sentMs: 0, minedMs: 0, finalMs: 0, hash: '' };
      })
    );
    while (accepted.some((a) => !a.finalMs)) {
      const rows = (await database.prepare(`SELECT id, status, tx_hash FROM operations WHERE kind = 'redeem'`).all<{ id: string; status: string; tx_hash: string | null }>()).results;
      for (const claim of accepted) {
        const row = rows.find((r) => r.id === claim.id)!;
        if (row.status === 'rejected') throw new Error('a claim was rejected');
        if (row.tx_hash && !claim.sentMs) [claim.sentMs, claim.hash] = [Date.now() - claimedAt, row.tx_hash];
        if (claim.sentMs && !claim.minedMs && (await stack.chain.publicClient.getTransactionReceipt({ hash: claim.hash as Hex }).catch(() => null))) claim.minedMs = Date.now() - claimedAt;
        if (row.status === 'confirmed' && !claim.finalMs) claim.finalMs = Date.now() - claimedAt;
      }
      if (Date.now() - claimedAt > 540_000) throw new Error('claims did not settle');
      await sleep(50);
    }
    const action = await stack.chain.publicClient.readContract({ address: stack.chain.actionGate, abi: actionGateAbi, functionName: 'getAction', args: [gateId, actionId] });
    if (action.redeemed !== count) throw new Error(`the chain counts ${action.redeemed} of ${count}`);
    const stage = (key: 'acceptedMs' | 'sentMs' | 'minedMs' | 'finalMs') => ({ median: median(accepted.map((a) => a[key])), last: Math.max(...accepted.map((a) => a[key])) });
    return {
      members: count,
      relayerKeys: LANES,
      createGroup: { answeredMs, gateFinalMs: gateMs, readyMs },
      claims: { accepted: stage('acceptedMs'), sent: stage('sentMs'), onChain: stage('minedMs'), final: stage('finalMs') },
      relayRoundTrips: relay.state.calls.length - relayCallsBefore
    };
  } finally {
    await stack.stop();
  }
}

const results = [];
for (const [i, count] of (process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1, 10, 25]).entries()) {
  const result = await measure(count, Number(process.env.PORT ?? 8990) + i);
  results.push(result);
  console.log(JSON.stringify(result));
}
process.exit(0);
