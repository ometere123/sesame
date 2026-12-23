// pnpm evidence:add-report <saesame-demo-report.json> --normal-connection
//
// Adds a report downloaded from the finished demo to the evidence. The transactions in it are read
// back from BNB testnet and must belong to the group the report names. What kind of connection it
// was cannot be read from a file, so whoever adds it has to say that it was an ordinary one.
import { readFileSync, writeFileSync } from 'node:fs';
import { rawIpAddresses, rpc, DIR } from './evidence-lib.mjs';
import { belongs, cleanReport } from './normal-report.mjs';

const [file, ...flags] = process.argv.slice(2);
if (!file || !flags.includes('--normal-connection')) {
  console.error('Use: pnpm evidence:add-report <report.json> --normal-connection\nThe flag states that a person ran the demo on an ordinary home, office or phone connection, not a server.');
  process.exit(2);
}
try {
  const { contracts } = JSON.parse(readFileSync('deployments/bsc-testnet.json', 'utf8'));
  const report = cleanReport(JSON.parse(readFileSync(file, 'utf8')), contracts);
  for (const t of report.transactions) {
    const receipt = await rpc.getTransactionReceipt({ hash: t.txHash }).catch(() => null);
    if (!belongs(receipt, report.gateId, contracts)) throw new Error(`${t.kind} ${t.txHash} is not a successful transaction of this group on BNB testnet.`);
  }
  const body = {
    kind: 'saesame.normal-connection',
    status: report.steps.every((s) => s.ok) ? 'passed' : 'incomplete',
    generatedAt: `${report.recordedOn}T00:00:00.000Z`,
    connection: 'An ordinary connection, as stated by the person who added this report. The file itself cannot prove it.',
    checked: 'The transactions were read back from BNB testnet and belong to the group named here. The steps and times are what the browser reported.',
    ...report
  };
  const text = `${JSON.stringify(body, null, 1)}\n`;
  if (rawIpAddresses(text).length) throw new Error('The report holds an address that is not masked.');
  writeFileSync(`${DIR}/normal-connection.json`, text);
  console.log(`Added: ${report.steps.filter((s) => s.ok).length} of ${report.steps.length} steps, ${report.transactions.length} transactions found on chain. Now run pnpm evidence:collect.`);
} catch (error) {
  console.error(`Not added. ${error.message}`);
  process.exit(1);
}
