/**
 * Creates single-use passes into the demo capacity reserved for reviewers. Run it yourself: it
 * prints the links once, on your terminal, and stores only their hashes in D1. Do not commit or
 * publish the output.
 *
 *   node scripts/judge-pass.mjs --count 5 --hours 168
 *
 * Needs a Cloudflare login that can write the database (`wrangler login` or CLOUDFLARE_API_TOKEN).
 * With the issuer token instead, POST /v1/issuer/demo-passes does the same.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const option = (name, fallback, max) => {
  const at = process.argv.indexOf(`--${name}`);
  const value = at === -1 ? fallback : Number(process.argv[at + 1]);
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`--${name} must be a whole number from 1 to ${max}`);
  return value;
};
const count = option('count', 3, 50);
const hours = option('hours', 168, 720);
const local = process.argv.includes('--local');
const app = process.env.SAESAME_APP ?? 'https://saesame.vercel.app';
const library = process.env.SAESAME_LIBRARY ?? 'https://saesame-consumer.vercel.app';

const passes = Array.from({ length: count }, () => randomBytes(32).toString('base64url'));
const expiresAt = Math.floor(Date.now() / 1000) + hours * 3600;
// Only hashes and a number reach the command line.
const rows = passes.map((pass) => `('${createHash('sha256').update(pass).digest('hex')}', ${expiresAt})`);
execFileSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', 'saesame-db', local ? '--local' : '--remote', '--command', `INSERT INTO demo_passes (pass_hash, expires_at) VALUES ${rows.join(', ')}`], {
  cwd: fileURLToPath(new URL('../apps/api', import.meta.url)),
  stdio: ['ignore', 'ignore', 'inherit']
});

console.log(`${count} single-use pass${count === 1 ? '' : 'es'}, valid until ${new Date(expiresAt * 1000).toISOString()}.`);
console.log('Each admits one practice session, through either of its two links: whichever is used first spends it.\n');
passes.forEach((pass, i) => console.log(`Pass ${i + 1}\n  Guided demo    ${app}/demo#pass=${pass}\n  Field Library  ${library}/#pass=${pass}\n`));
