/**
 * Saesame API. No CORS headers are sent on purpose: holder traffic arrives from a Nym exit, not
 * from a browser origin, so a page calling this API directly cannot read the response.
 * Nothing logs request bodies, tokens, proofs or client addresses.
 */
import { Hono } from 'hono';
import { CHAIN_ID } from '@saesame/types';
import { capabilityPublicJwk } from './capability.ts';
import { assertDeploymentIdentity, contractsOf, rpc, relayerRoute } from './chain.ts';
import { demo } from './demo.ts';
import { doors } from './doors.ts';
import { wallet } from './wallet.ts';
import { ApiError, randomHex, sameDigest, sha256Hex, type Env, type JobMessage } from './env.ts';
import { holder } from './holder.ts';
import { votes } from './votes.ts';
import { bearer, failure, ok, type App } from './http.ts';
import { issuer } from './issuer.ts';
import { isJobName, jobStatus, runJob, type JobName } from './jobs.ts';
import { advance, awake, issuerAddress, relayerAddresses } from './relayer.ts';

const app = new Hono<App>();

app.use('*', async (c, next) => {
  c.set('requestId', randomHex(12).slice(2));
  await next();
  c.header('cache-control', 'no-store');
  c.header('x-content-type-options', 'nosniff');
  c.header('referrer-policy', 'no-referrer');
});

app.get('/v1/health', async (c) => {
  const safely = <T>(work: () => T): T | null => {
    try {
      return work();
    } catch {
      return null;
    }
  };
  let chain = 'unconfigured';
  if (safely(() => contractsOf(c.env))) {
    chain = await assertDeploymentIdentity(c.env, rpc(c.env)).then(
      () => 'ok',
      (error: unknown) => (error instanceof ApiError ? error.code : 'error')
    );
  }
  const jobs = await jobStatus(c.env).catch(() => null);
  return ok(c, {
    service: 'saesame-api',
    chainId: CHAIN_ID,
    chain,
    contracts: safely(() => contractsOf(c.env)),
    relayer: safely(() => relayerAddresses(c.env)[0] ?? null),
    relayers: safely(() => relayerAddresses(c.env)),
    relayerRoute: safely(() => relayerRoute(c.env)),
    issuer: safely(() => issuerAddress(c.env)),
    capabilityKey: safely(() => capabilityPublicJwk(c.env)),
    adminConfigured: Boolean(c.env.ADMIN_AUTH_SECRET),
    drivers: { database: 'd1', objects: 'r2', scheduler: c.env.SCHEDULER_DRIVER },
    jobs
  });
});

/** Called by the external scheduler. These jobs maintain state; none of them grants access. */
app.post('/v1/internal/jobs/:job', async (c) => {
  const expected = c.env.SCHEDULER_AUTH_TOKEN;
  if (!expected) throw new ApiError('NOT_CONFIGURED');
  if (!sameDigest(await sha256Hex(bearer(c)), await sha256Hex(expected))) throw new ApiError('UNAUTHORIZED');
  const job = c.req.param('job');
  if (!isJobName(job)) throw new ApiError('NOT_FOUND');
  return ok(c, { job, ...(await runJob(c.env, job)) });
});

app.route('/v1/issuer', issuer);
app.route('/v1/demo', demo);
app.route('/v1', holder);
app.route('/v1', votes);
app.route('/v1', doors);
app.route('/v1', wallet);

app.notFound((c) => failure(c, 'NOT_FOUND'));
app.onError((error, c) => {
  if (error instanceof ApiError) return failure(c, error.code, error.admission);
  // Name only: messages can carry request data.
  console.error(JSON.stringify({ event: 'unhandled', error: error.name, path: c.req.routePath }));
  return failure(c, 'INTERNAL');
});

/** For copies that use Cloudflare's own timer instead of an external one. See scripts/setup.mjs. */
const JOB_AT: Record<string, JobName> = { '* * * * *': 'reconcile', '*/5 * * * *': 'sync', '23 * * * *': 'cleanup' };

export default {
  fetch: app.fetch,

  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    const job = JOB_AT[event.cron];
    if (job) await runJob(env, job);
  },

  async queue(batch: MessageBatch<JobMessage>, env: Env): Promise<void> {
    // Messages only wake the relayer; the database is authoritative about what to do next.
    await awake(env);
    // A run that failed has arranged the next one itself, so the message is not delivered again.
    await advance(env, Math.min(...batch.messages.map((m) => m.body.hop ?? 0))).catch((error: Error) => console.warn(JSON.stringify({ event: 'relayer_failed', error: error.message.slice(0, 60) })));
    batch.ackAll();
  }
} satisfies ExportedHandler<Env, JobMessage>;
