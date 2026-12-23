/**
 * Scheduled work, triggered over HTTPS by an external scheduler. Every job is bounded and
 * idempotent, a lease stops overlapping runs, and none of them grants access: protected routes
 * read the current chain state themselves.
 */
import type { Hex } from 'viem';
import { documentHash } from '@saesame/types';
import { assertDeploymentIdentity, finalizedGate, rpc, relayerRoute } from './chain.ts';
import { purgeDemoSessions } from './demo.ts';
import { tendDoors } from './doors.ts';
import { ApiError, now, type Env } from './env.ts';
import { removeExpired } from './gates.ts';
import { advance, wake } from './relayer.ts';

const PERIOD_SECONDS = { reconcile: 60, sync: 300, cleanup: 3600 } as const;
export type JobName = keyof typeof PERIOD_SECONDS;
export const isJobName = (name: string): name is JobName => Object.hasOwn(PERIOD_SECONDS, name);

const LEASE_SECONDS = 55;
const GATES_PER_SYNC = 5;
/** Practice gates are re-checked while new; after that they would crowd out members' gates. */
const PRACTICE_SYNC_SECONDS = 2 * 3600;

async function reconcile(env: Env): Promise<string> {
  let state = 'idle';
  if (relayerRoute(env) === 'mixnet') {
    // Through the mixnet a pass can outlast the scheduler's request, so it only wakes the queue.
    const waiting = await env.DB.prepare(`SELECT 1 AS one FROM operations WHERE status IN ('queued','submitted','reconciling') LIMIT 1`).first();
    if (waiting) {
      await wake(env);
      state = 'woken';
    }
  } else {
    state = await advance(env);
  }
  const open = await env.DB.prepare(`SELECT COUNT(*) AS n FROM operations WHERE status IN ('queued','submitted','reconciling')`).first<{ n: number }>();
  return `relayer=${state} open=${open?.n ?? 0}`;
}

/** Checks, for the least recently checked gates, that the stored snapshot is the anchored one. */
async function sync(env: Env): Promise<string> {
  const client = rpc(env);
  await assertDeploymentIdentity(env, client);
  const gates = await env.DB.prepare(
    `SELECT g.gate_id FROM gates g LEFT JOIN gate_health h ON h.gate_id = g.gate_id
     WHERE g.gate_id NOT IN (SELECT gate_id FROM demo_sessions WHERE created_at < ?2)
     ORDER BY COALESCE(h.checked_at, 0) LIMIT ?1`
  )
    .bind(GATES_PER_SYNC, now() - PRACTICE_SYNC_SECONDS)
    .all<{ gate_id: Hex }>();
  const counts: Record<string, number> = {};
  for (const { gate_id: gateId } of gates.results) {
    let status: string;
    let epoch = 0;
    try {
      const state = await finalizedGate(env, client, gateId);
      epoch = state.epoch;
      const row = await env.DB.prepare('SELECT object_key, root FROM epochs WHERE gate_id = ?1 AND epoch = ?2')
        .bind(gateId, epoch)
        .first<{ object_key: string; root: string }>();
      const object = row && (await env.CONTENT.get(row.object_key));
      if (!row || !object) status = 'snapshot_missing';
      else if (documentHash(await object.text()) !== state.snapshotHash || BigInt(row.root) !== state.root) status = 'snapshot_mismatch';
      else {
        status = 'in_sync';
        await env.DB.prepare('UPDATE epochs SET anchored_at = ?3 WHERE gate_id = ?1 AND epoch = ?2 AND anchored_at IS NULL').bind(gateId, epoch, now()).run();
      }
    } catch (error) {
      // NOT_FOUND here means the creation transaction has not finalised yet.
      if (!(error instanceof ApiError) || error.code !== 'NOT_FOUND') throw error;
      status = 'pending';
    }
    await env.DB.prepare(
      `INSERT INTO gate_health (gate_id, status, epoch, checked_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (gate_id) DO UPDATE SET status = ?2, epoch = ?3, checked_at = ?4`
    )
      .bind(gateId, status, epoch, now())
      .run();
    counts[status] = (counts[status] ?? 0) + 1;
  }
  // Reached only when the chain could be read. A failure here must not fail the checks above.
  const doors = await tendDoors(env).catch(() => 'failed');
  return [`checked=${gates.results.length}`, ...Object.entries(counts).map(([k, v]) => `${k}=${v}`), ...(doors === 'off' ? [] : [`doors=${doors}`])].join(' ');
}

async function cleanup(env: Env): Promise<string> {
  const at = now();
  const results = await env.DB.batch([
    env.DB.prepare('DELETE FROM challenges WHERE challenge_id IN (SELECT challenge_id FROM challenges WHERE expires_at < ?1 LIMIT 500)').bind(at - 3_600),
    env.DB.prepare('DELETE FROM rate_counters WHERE expires_at < ?1').bind(at),
    env.DB.prepare('DELETE FROM issuer_invites WHERE expires_at < ?1').bind(at),
    env.DB.prepare('DELETE FROM demo_passes WHERE expires_at < ?1').bind(at),
    // Documented expiry for unsent proof payloads.
    env.DB.prepare(`UPDATE operations SET status = 'rejected', reason = 'INTERNAL', payload = NULL, updated_at = ?1 WHERE status = 'queued' AND created_at < ?2`).bind(at, at - 86_400),
    env.DB.prepare('DELETE FROM wallet_challenges WHERE expires_at < ?1').bind(at)
  ]);
  const [challenges, counters, invites, passes, expired] = results.map((r) => r.meta.changes);
  const demos = await purgeDemoSessions(env);
  const memberships = await removeExpired(env);
  return `challenges=${challenges} counters=${counters} invites=${invites} passes=${passes} expired=${expired} demos=${demos} memberships=${memberships.published}/${memberships.published + memberships.waiting}`;
}

const JOBS: Record<JobName, (env: Env) => Promise<string>> = { reconcile, sync, cleanup };

export async function runJob(env: Env, name: JobName): Promise<{ outcome: 'ran' | 'skipped'; detail?: string }> {
  const at = now();
  // A second call inside half a period, or while a run holds the lease, does nothing.
  const claim = await env.DB.prepare('UPDATE job_runs SET lease_until = ?2, last_started = ?3 WHERE name = ?1 AND lease_until < ?3 AND last_started <= ?4')
    .bind(name, at + LEASE_SECONDS, at, at - PERIOD_SECONDS[name] / 2)
    .run();
  if (claim.meta.changes !== 1) return { outcome: 'skipped' };
  try {
    const detail = await JOBS[name](env);
    await env.DB.prepare('UPDATE job_runs SET lease_until = 0, last_success = ?2, detail = ?3, runs = runs + 1 WHERE name = ?1').bind(name, now(), detail).run();
    return { outcome: 'ran', detail };
  } catch (error) {
    // Allow the next call to retry immediately.
    const code = error instanceof ApiError ? error.code : 'INTERNAL';
    await env.DB.prepare('UPDATE job_runs SET lease_until = 0, last_started = 0, last_failure = ?2, detail = ?3 WHERE name = ?1').bind(name, now(), code).run();
    throw error;
  }
}

export async function jobStatus(env: Env) {
  const rows = await env.DB.prepare('SELECT name, last_success, last_failure, detail, runs FROM job_runs ORDER BY name').all();
  return rows.results;
}
