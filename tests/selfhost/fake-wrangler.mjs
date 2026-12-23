#!/usr/bin/env node
// Behaves like the parts of wrangler that scripts/setup.mjs uses, on an account kept in a file.
// Every call is written down with its input, so that a test can look for secrets.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const FILE = process.env.FAKE_ACCOUNT;
const account = JSON.parse(readFileSync(FILE, 'utf8'));
const args = process.argv.slice(2);
const input = readFileSync(0, 'utf8');
appendFileSync(`${FILE}.log`, `${JSON.stringify({ args, input })}\n`);
const line = args.join(' ');
const done = (text = '') => {
  writeFileSync(FILE, JSON.stringify(account));
  console.log(text);
  process.exit(0);
};
const fail = (text) => {
  console.error(`✘ [ERROR] ${text}`);
  process.exit(1);
};
const after = (flag) => args[args.indexOf(flag) + 1];

if (account.failOnce && line.startsWith(account.failOnce)) {
  delete account.failOnce;
  writeFileSync(FILE, JSON.stringify(account));
  fail('Something went wrong on the way');
}
if (line === 'whoami --json' && !account.signedIn) fail('Not authenticated');
if (line === 'whoami --json') done(JSON.stringify({ loggedIn: true, accounts: [{ id: 'a'.repeat(32), name: 'Test' }] }));
if (line === 'd1 list --json') done(JSON.stringify(account.databases));
if (line.startsWith('d1 create ')) done(void account.databases.push({ name: args[2], uuid: crypto.randomUUID() }));
if (line.startsWith('d1 migrations apply ')) done(void (account.migrated = after('--config')));
if (line === 'r2 bucket list') done(account.buckets.map((b) => `name:           ${b}\ncreation_date:  2026-12-01`).join('\n\n'));
if (line.startsWith('r2 bucket create ')) done(void account.buckets.push(args[3]));
if (line.startsWith('queues list')) done(after('--page') === '1' ? account.queues.map((q) => `│ ${'b'.repeat(32)} │ ${q} │`).join('\n') : 'No queues');
if (line.startsWith('queues create ')) done(void account.queues.push(args[2]));
if (line.startsWith('secret list ')) {
  const worker = account.workers[after('--name')];
  if (!worker) fail('Worker not found. [code: 10007]');
  done(JSON.stringify(Object.keys(worker).map((name) => ({ name, type: 'secret_text' }))));
}
if (line.startsWith('deploy ')) {
  const { name } = JSON.parse(readFileSync(after('--config'), 'utf8'));
  account.workers[name] ??= {};
  account.deploys = (account.deploys ?? 0) + 1;
  done(`Deployed ${name}\n  https://${name}.somebody.workers.dev`);
}
if (line.startsWith('secret bulk ')) done(void Object.assign(account.workers[after('--name')], JSON.parse(input)));
fail(`Unknown arguments: ${line}`);
