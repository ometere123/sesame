/**
 * Builds, packs and publishes @saesame/sdk.
 *
 *   node scripts/release-sdk.mjs            packs and lists what would be published
 *   node scripts/release-sdk.mjs --publish  publishes to npm (needs an npm token in npm's config)
 *
 * The published manifest drops development fields, so it names no unpublished workspace package.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const publish = process.argv.includes('--publish');
const work = mkdtempSync(join(tmpdir(), 'saesame-release-'));
const run = (command, args, cwd = root) => execFileSync(command, args, { cwd, stdio: 'inherit' });

try {
  if (publish && execFileSync('git', ['status', '--porcelain'], { cwd: root }).toString().trim()) {
    throw new Error('Commit everything before publishing, so the release matches one commit.');
  }
  run('pnpm', ['--filter', '@saesame/sdk', 'build']);
  run('pnpm', ['--filter', '@saesame/sdk', 'pack', '--pack-destination', work]);
  run('tar', ['-xzf', join(work, readdirSync(work).find((f) => f.endsWith('.tgz'))), '-C', work]);

  const staged = join(work, 'package');
  const manifest = JSON.parse(readFileSync(join(staged, 'package.json'), 'utf8'));
  delete manifest.devDependencies;
  delete manifest.scripts;
  manifest.gitHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
  const unpublished = Object.entries(manifest.dependencies).filter(([name, range]) => name.startsWith('@saesame/') || String(range).startsWith('workspace:'));
  if (unpublished.length) throw new Error(`The package depends on private modules: ${unpublished.map(([n]) => n).join(', ')}`);
  writeFileSync(join(staged, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const tarball = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', work], { cwd: staged }).toString())[0];
  const sha256 = createHash('sha256').update(readFileSync(join(work, tarball.filename.replace('@', '').replace('/', '-')))).digest('hex');
  console.log(`${manifest.name}@${manifest.version} from ${manifest.gitHead}`);
  for (const file of tarball.files) console.log(`  ${String(file.size).padStart(9)}  ${file.path}`);
  console.log(`integrity ${tarball.integrity}\nsha256    ${sha256}`);

  if (publish) run('npm', ['publish', join(work, tarball.filename.replace('@', '').replace('/', '-')), '--access', 'public', ...(process.env.GITHUB_ACTIONS ? ['--provenance'] : [])]);
} finally {
  rmSync(work, { recursive: true, force: true });
}
