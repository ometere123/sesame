// node scripts/export-consumer.mjs <directory>: writes the reference consumer as a standalone
// repository, with its own lock file, checks and live journey. Nothing from the monorepo is linked.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const target = process.argv[2] && resolve(process.argv[2]);
if (!target) throw new Error('usage: node scripts/export-consumer.mjs <directory>');
const source = 'examples/external-host';

mkdirSync(`${target}/test`, { recursive: true });
mkdirSync(`${target}/.github/workflows`, { recursive: true });
for (const name of ['index.html', 'vite.config.ts', 'tsconfig.json', 'vercel.json', 'copy-artifacts.mjs', '.gitignore', 'package-lock.json', 'src', 'api']) {
  cpSync(`${source}/${name}`, `${target}/${name}`, { recursive: true });
}
cpSync('LICENSE', `${target}/LICENSE`);
mkdirSync(`${target}/docs`, { recursive: true });
cpSync('apps/web/public/field-library.png', `${target}/docs/field-library.png`);

const pkg = JSON.parse(readFileSync(`${source}/package.json`, 'utf8'));
Object.assign(pkg, { name: 'saesame-field-library', license: 'MIT' });
pkg.scripts['test:e2e'] = 'tsx test/journey.ts';
Object.assign(pkg.devDependencies, { '@playwright/test': '1.63.0', tsx: '4.23.16' });
writeFileSync(`${target}/package.json`, `${JSON.stringify(pkg, null, 2)}\n`);

const journey = readFileSync('tests/e2e/consumer.ts', 'utf8')
  .replace('tsx tests/e2e/consumer.ts', 'npm run test:e2e')
  .replaceAll("'evidence/private/e2e'", "'test-results'")
  .replace("mkdirSync('evidence/public', { recursive: true });\n", '')
  .replace('`evidence/public/e2e-${kind}.json`', '`test-results/${kind}.json`');
if (journey.includes('evidence/')) throw new Error('the exported journey still writes into the monorepo layout');
writeFileSync(`${target}/test/journey.ts`, journey);
writeFileSync(`${target}/.gitignore`, `${readFileSync(`${source}/.gitignore`, 'utf8')}test-results/\n`);

const readme = readFileSync(`${source}/README.md`, 'utf8')
  .replace('nothing else from the Saesame repository', 'nothing else from the [Saesame repository](https://github.com/ometere123/sesame)')
  .replace(
    /## Checks[\s\S]*$/,
    '## Checks\n\n`npm run test:e2e` plays the whole journey against the deployed application over the real Nym\nmixnet (set `E2E_CONSUMER` for another address). It needs a network that can reach Nym gateways;\nthe `journey` workflow runs it on GitHub. Tests against a local chain live in the Saesame repository.\n\nThis repository is generated from `examples/external-host` there by `scripts/export-consumer.mjs`,\nso that there is one maintained copy. Send changes to the Saesame repository.\n'
  )
  .replace(
    '```bash\nnpm install\nnpm run build\n```',
    '```bash\nnpm install\nnpm run build\n```'
  );
const picture = 'The Field Library home page, headed “It knows you belong. It never asks who you are.”';
const standalone = readme
  .replace('BNB Smart Chain testnet only.\n', `BNB Smart Chain testnet only.\n\n![${picture}](docs/field-library.png)\n`)
  .concat(
    '\n## More\n\n- [Developer documentation](https://saesame.vercel.app/developers) and [BNB Chain integration](https://saesame.vercel.app/developers/bnb-chain)\n- [Evidence from the live deployment](https://saesame.vercel.app/evidence)\n- [`@saesame/sdk` on npm](https://www.npmjs.com/package/@saesame/sdk)\n\nMIT licence.\n'
  );
if (!standalone.includes('docs/field-library.png')) throw new Error('the README no longer has the line the picture follows');
writeFileSync(`${target}/README.md`, standalone);

const setup = `      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
`;
writeFileSync(
  `${target}/.github/workflows/ci.yml`,
  `name: ci\non:\n  push:\n    branches: [main]\npermissions:\n  contents: read\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n${setup}      - run: npm run build\n`
);
writeFileSync(
  `${target}/.github/workflows/journey.yml`,
  `name: journey\n# The deployed application, every step, over the real Nym mixnet. No secrets.\non:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n  journey:\n    runs-on: ubuntu-latest\n    timeout-minutes: 30\n    steps:\n${setup}      - run: npx playwright install --with-deps chromium\n      - run: npm run test:e2e\n      - uses: actions/upload-artifact@v4\n        if: always()\n        with:\n          name: journey\n          path: test-results\n`
);
console.log(`exported to ${target}; run npm install there once to add the test tools to the lock file`);
