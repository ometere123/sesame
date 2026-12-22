// Serve the circuit files from this application's own origin. The SDK checks their hashes.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const entry = createRequire(import.meta.url).resolve('@saesame/sdk');
const artifacts = join(dirname(entry), '..', 'artifacts');
mkdirSync('public/artifacts', { recursive: true });
for (const name of ['semaphore-10.wasm', 'semaphore-10.zkey']) copyFileSync(join(artifacts, name), join('public/artifacts', name));
