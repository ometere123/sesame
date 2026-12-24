import tseslint from 'typescript-eslint';

// Protected holder code must not reach the network except through privacyFetch.
const bannedGlobals = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({
  name,
  message: 'Protected flows must use privacyFetch from @saesame/nym-transport (no clearnet fallback).'
}));

export default tseslint.config(
  { ignores: ['**/dist/**', '**/.next/**', '**/next-env.d.ts', '**/node_modules/**', '**/out/**', '**/cache/**', '**/.wrangler/**', '**/.vercel/**', 'tests/.web-*/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['packages/sdk/src/**/*.{ts,tsx}', 'packages/proofs/src/**/*.ts', 'apps/web/src/**/*.{ts,tsx}', 'examples/external-host/src/**/*.{ts,tsx}', 'relay/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-globals': ['error', ...bannedGlobals],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'fetch', message: 'Use privacyFetch.' },
        { object: 'globalThis', property: 'fetch', message: 'Use privacyFetch.' },
        { object: 'navigator', property: 'sendBeacon', message: 'No beacons.' }
      ],
      'no-restricted-imports': ['error', { paths: ['axios', 'ethers'].map((name) => ({ name, message: 'Uses a clearnet transport by default.' })) }]
    }
  },
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }] } }
);
