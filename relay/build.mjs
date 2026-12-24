// Writes a Vercel Build Output API bundle: one Node function holding the handler, the tunnel
// thread and the Nym wasm it loads from beside itself. Nothing is resolved at run time.
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const output = join(here, '.vercel/output');
const func = join(output, 'functions/relay.func');
rmSync(output, { recursive: true, force: true });
mkdirSync(func, { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // For the CommonJS dependencies inside the bundle.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning'
};
await build({ ...common, entryPoints: [join(here, 'src/index.ts')], outfile: join(func, 'index.mjs') });
await build({ ...common, entryPoints: [join(here, 'src/worker.ts')], outfile: join(func, 'worker.mjs') });

const transport = createRequire(join(here, '../packages/nym-transport/package.json'));
const mixFetch = createRequire(transport.resolve('@nymproject/mix-fetch'));
// The package's Node build sits in dist/node, next to its wasm.
const tunnelRoot = dirname(dirname(dirname(mixFetch.resolve('@nymproject/mix-tunnel'))));
copyFileSync(join(tunnelRoot, 'dist/node/smolmix_wasm_bg.wasm'), join(func, 'smolmix_wasm_bg.wasm'));

writeFileSync(join(func, '.vc-config.json'), JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false,
  // Long enough for a slow call, the window in which the tunnel is held open, and a slow last ping.
  maxDuration: 240,
  // One region per relay, so calls find the instance whose tunnel is already open. The second relay
  // is this same bundle in another project and region, so one outage does not take both.
  regions: [process.env.RELAY_REGION ?? 'iad1'] }));
writeFileSync(join(func, 'package.json'), JSON.stringify({ type: 'module' }));
writeFileSync(join(output, 'config.json'), JSON.stringify({ version: 3, routes: [{ src: '/(.*)', dest: '/relay' }] }));
console.log('relay bundle written to .vercel/output');
