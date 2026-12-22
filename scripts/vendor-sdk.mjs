// Packs the SDK into the example consumer and records the tarball's checksum in its lockfile.
// `npm install` alone keeps the old checksum, which fails on a machine without the old cache.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const vendor = 'examples/external-host/vendor';
const lockPath = 'examples/external-host/package-lock.json';
const run = (args) => execFileSync('pnpm', args, { stdio: 'inherit' });
run(['--filter', '@saesame/sdk', 'build']);
run(['--filter', '@saesame/sdk', 'pack', '--pack-destination', `${process.cwd()}/${vendor}`]);

const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const { version, resolved, integrity: _old, ...rest } = lock.packages['node_modules/@saesame/sdk'];
const integrity = `sha512-${createHash('sha512').update(readFileSync(`examples/external-host/${resolved.replace('file:', '')}`)).digest('base64')}`;
lock.packages['node_modules/@saesame/sdk'] = { version, resolved, integrity, ...rest };
writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
console.log(`vendored @saesame/sdk ${version}`);
