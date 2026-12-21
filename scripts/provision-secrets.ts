/**
 * Creates missing Worker secrets and the three cron-job.org jobs. Values are generated here and
 * sent only to their destinations: never printed, logged or written to the repository.
 *
 *   CLOUDFLARE_ACCOUNT_ID=… ADMIN_TOKEN_FILE=/private/path \
 *   NODE_USE_ENV_PROXY=1 tsx scripts/provision-secrets.ts
 *
 * API credentials for Cloudflare and cron-job.org come from CLOUDFLARE_API_TOKEN and
 * CRONJOB_API_KEY, or are added to the requests by the environment's network proxy.
 * Existing secrets are kept. The scheduler token is replaced only when the jobs that need it
 * do not exist yet, because its value cannot be read back.
 */
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { exportJWK, generateKeyPair } from 'jose';
import { generatePrivateKey } from 'viem/accounts';

const WORKER = 'saesame-api';
const API_URL = process.env.SAESAME_API_URL ?? 'https://saesame-api.delealufejoel.workers.dev';
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!account) throw new Error('CLOUDFLARE_ACCOUNT_ID is required');

const authorization = (token?: string): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {});

async function cloudflare<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...authorization(process.env.CLOUDFLARE_API_TOKEN) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const json = (await response.json()) as { success: boolean; result: T; errors: Array<{ code: number; message: string }> };
  // Error text only: a request body may hold a secret.
  if (!json.success) throw new Error(`Cloudflare ${method} ${path}: ${response.status} ${json.errors.map((e) => e.message).join('; ')}`);
  return json.result;
}

async function cronJob<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`https://api.cron-job.org${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...authorization(process.env.CRONJOB_API_KEY) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (!response.ok) throw new Error(`cron-job.org ${method} ${path}: ${response.status}`);
  return (await response.json()) as T;
}

const existing = new Set((await cloudflare<Array<{ name: string }>>('GET', `/workers/scripts/${WORKER}/secrets`)).map((s) => s.name));
const put = async (name: string, text: string) => {
  await cloudflare('PUT', `/workers/scripts/${WORKER}/secrets`, { name, text, type: 'secret_text' });
  console.log(`${name}: provisioned`);
};
const ensure = async (name: string, generate: () => string | Promise<string>) => {
  if (existing.has(name)) console.log(`${name}: exists, kept`);
  else await put(name, await generate());
};

await ensure('RELAYER_PRIVATE_KEY', generatePrivateKey);
await ensure('ISSUER_SIGNING_KEY', generatePrivateKey);
await ensure('CAPABILITY_SIGNING_PRIVATE_KEY', async () => {
  const { privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  return JSON.stringify({ ...(await exportJWK(privateKey)), alg: 'EdDSA' });
});
await ensure('ADMIN_AUTH_SECRET', () => {
  const token = randomBytes(32).toString('base64url');
  const file = process.env.ADMIN_TOKEN_FILE;
  if (!file) throw new Error('ADMIN_TOKEN_FILE is required to receive the new admin token');
  writeFileSync(file, token, { mode: 0o600 });
  return createHash('sha256').update(token).digest('hex');
});

const JOBS = [
  { job: 'reconcile', title: 'Saesame: reconcile transactions', minutes: [-1] },
  { job: 'sync', title: 'Saesame: snapshot sync and health', minutes: Array.from({ length: 12 }, (_, i) => i * 5) },
  { job: 'cleanup', title: 'Saesame: expired data cleanup', minutes: [23] }
];
const current = (await cronJob<{ jobs: Array<{ jobId: number; url: string }> }>('GET', '/jobs')).jobs;
const missing = JOBS.filter((j) => !current.some((c) => c.url === `${API_URL}/v1/internal/jobs/${j.job}`));

if (missing.length === 0 && existing.has('SCHEDULER_AUTH_TOKEN')) {
  console.log('SCHEDULER_AUTH_TOKEN: exists, kept; all cron-job.org jobs exist');
} else {
  const token = randomBytes(32).toString('base64url');
  await put('SCHEDULER_AUTH_TOKEN', token);
  for (const { job, title, minutes } of JOBS) {
    const url = `${API_URL}/v1/internal/jobs/${job}`;
    const definition = {
      url,
      title,
      enabled: true,
      saveResponses: true,
      requestMethod: 1,
      requestTimeout: 30,
      schedule: { timezone: 'UTC', expiresAt: 0, hours: [-1], mdays: [-1], minutes, months: [-1], wdays: [-1] },
      extendedData: { headers: { Authorization: `Bearer ${token}` } }
    };
    const found = current.find((c) => c.url === url);
    if (found) {
      await cronJob('PATCH', `/jobs/${found.jobId}`, { job: definition });
      console.log(`cron-job.org ${job}: updated job ${found.jobId}`);
    } else {
      const created = await cronJob<{ jobId: number }>('PUT', '/jobs', { job: definition });
      console.log(`cron-job.org ${job}: created job ${created.jobId}`);
    }
    // The API allows one write per second.
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
}
