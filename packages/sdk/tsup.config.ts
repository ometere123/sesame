import { copyFileSync, mkdirSync } from 'node:fs';
import { defineConfig } from 'tsup';

// Internal workspace packages are bundled; third-party libraries stay as pinned dependencies.
export default defineConfig({
  entry: ['src/index.ts', 'src/verify.ts'],
  format: ['esm'],
  target: 'es2022',
  platform: 'browser',
  tsconfig: 'tsconfig.build.json',
  dts: { resolve: [/^@saesame\//] },
  noExternal: [/^@saesame\//],
  external: [/^@nymproject\//, /^@semaphore-protocol\//, 'viem', /^viem\//, 'zod'],
  clean: true,
  sourcemap: true,
  async onSuccess() {
    mkdirSync('artifacts', { recursive: true });
    for (const name of ['semaphore-10.wasm', 'semaphore-10.zkey', 'semaphore-10.json']) {
      copyFileSync(`../../apps/web/public/artifacts/${name}`, `artifacts/${name}`);
    }
  }
});
