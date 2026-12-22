// Makes the token the Worker presents to the relay. The token goes straight into the Worker's
// secret store and is never printed or written; the repository gets only its SHA-256, which the
// relay compares against. Run again to rotate, then commit and redeploy the relay.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const token = randomBytes(48).toString('base64url');
const put = spawnSync('pnpm', ['exec', 'wrangler', 'secret', 'put', 'RELAY_TOKEN'], {
  cwd: at('apps/api'),
  input: token,
  encoding: 'utf8',
  env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }
});
if (put.status !== 0) {
  console.error('wrangler could not store the secret; nothing was changed in the repository');
  process.exit(1);
}
writeFileSync(at('relay/src/token.sha256.json'), `${JSON.stringify({ sha256: createHash('sha256').update(token).digest('hex') })}\n`);
console.log('RELAY_TOKEN stored on saesame-api; its digest written to relay/src/token.sha256.json');
