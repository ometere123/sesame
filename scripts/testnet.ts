/**
 * BNB testnet deployer with a hard spending ceiling.
 *
 *   tsx scripts/testnet.ts deploy
 *   tsx scripts/testnet.ts fund <address> <tBNB>
 *
 * The deployer key is read from DEPLOYER_PRIVATE_KEY and never printed or stored. Every
 * transaction is written to the ledger before its receipt is awaited, so a rerun cannot pay
 * twice. Testnet (chain 97) only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  createPublicClient, createWalletClient, encodeDeployData, formatEther, http, isAddress, keccak256, parseEther,
  type Abi, type Address, type Hex, type PublicClient
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';
import { actionGateAbi, gateRegistryAbi, readersChoiceAbi, semaphoreVerifierAbi } from '../packages/contracts/generated/index.ts';
import { actionGateBytecode, gateRegistryBytecode, readersChoiceBytecode, semaphoreVerifierBytecode } from '../packages/contracts/generated/bytecode.ts';

const CEILING = parseEther('0.45');
const RESERVE = parseEther('0.05');
const MIN_GAS_PRICE = 100_000_000n;
/** The example ballot takes the word of the deployed service's issuer, until mid-2027. */
const LIBRARY_ISSUER: Address = '0xC27F0982e0F170412BCE0884D08012bf6b5a05F0';
const BALLOT_CLOSES = BigInt(Date.UTC(2027, 5, 30) / 1000);
const LEDGER = new URL('../deployments/bsc-testnet.json', import.meta.url);
const RPC = process.env.BSC_TESTNET_RPC_URL ?? 'https://bsc-testnet-rpc.publicnode.com';

interface Entry {
  purpose: string;
  hash: Hex;
  value: string;
  status: 'pending' | 'success' | 'reverted';
  block?: string;
  gasUsed?: string;
  effectiveGasPrice?: string;
  cost?: string;
}
interface Ledger {
  chainId: 97;
  deployer: Address;
  ceilingWei: string;
  contracts: Record<string, { address: Address; txHash: Hex; block: string; codeHash: Hex; constructorArgs: string[] }>;
  transactions: Entry[];
}

let key = (process.env.DEPLOYER_PRIVATE_KEY ?? '').trim();
if (!key) throw new Error('DEPLOYER_PRIVATE_KEY is not set');
if (!key.startsWith('0x')) key = `0x${key}`;
const account = privateKeyToAccount(key as Hex);
const client = createPublicClient({ chain: bscTestnet, transport: http(RPC) }) as PublicClient;
const wallet = createWalletClient({ account, chain: bscTestnet, transport: http(RPC) });

const ledger: Ledger = existsSync(LEDGER)
  ? (JSON.parse(readFileSync(LEDGER, 'utf8')) as Ledger)
  : { chainId: 97, deployer: account.address, ceilingWei: CEILING.toString(), contracts: {}, transactions: [] };

const save = () => {
  mkdirSync(new URL('.', LEDGER), { recursive: true });
  writeFileSync(LEDGER, `${JSON.stringify(ledger, null, 2)}\n`);
};

/** Cost of everything sent so far; a pending entry counts its value until its receipt is known. */
const spent = () => ledger.transactions.reduce((sum, t) => sum + BigInt(t.value) + BigInt(t.cost ?? '0'), 0n);

async function settle(entry: Entry) {
  const receipt = await client.waitForTransactionReceipt({ hash: entry.hash, confirmations: 3, timeout: 180_000 });
  entry.status = receipt.status;
  entry.block = receipt.blockNumber.toString();
  entry.gasUsed = receipt.gasUsed.toString();
  entry.effectiveGasPrice = receipt.effectiveGasPrice.toString();
  entry.cost = (receipt.gasUsed * receipt.effectiveGasPrice).toString();
  if (receipt.status !== 'success') entry.value = '0';
  save();
  if (receipt.status !== 'success') throw new Error(`${entry.purpose} reverted: ${entry.hash}`);
  return receipt;
}

async function send(purpose: string, tx: { to?: Address; data?: Hex; value?: bigint }) {
  if ((await client.getChainId()) !== 97) throw new Error('refusing to send: RPC is not BNB testnet');
  for (const pending of ledger.transactions.filter((t) => t.status === 'pending')) await settle(pending);

  const value = tx.value ?? 0n;
  const gas = ((await client.estimateGas({ account, ...tx, value })) * 12n) / 10n;
  const quoted = await client.getGasPrice();
  const gasPrice = quoted > MIN_GAS_PRICE ? quoted : MIN_GAS_PRICE;
  const worstCase = gas * gasPrice + value;
  const balance = await client.getBalance({ address: account.address });
  if (spent() + worstCase > CEILING) throw new Error(`ceiling: ${formatEther(spent())} spent, ${formatEther(worstCase)} requested`);
  if (balance - worstCase < RESERVE) throw new Error(`reserve: balance ${formatEther(balance)} tBNB is too low`);

  const hash = await wallet.sendTransaction({ ...tx, value, gas, gasPrice });
  const entry: Entry = { purpose, hash, value: value.toString(), status: 'pending' };
  ledger.transactions.push(entry);
  save();
  return settle(entry);
}

async function deploy(name: string, abi: Abi, bytecode: Hex, args: readonly unknown[] = []) {
  const known = ledger.contracts[name];
  if (known) {
    const code = await client.getCode({ address: known.address });
    if (code && keccak256(code) === known.codeHash) {
      console.log(`${name}: reusing ${known.address}`);
      return known.address;
    }
    throw new Error(`${name}: recorded deployment does not match chain state`);
  }
  const receipt = await send(`deploy ${name}`, { data: encodeDeployData({ abi, bytecode, args }) });
  const address = receipt.contractAddress!;
  const code = await client.getCode({ address });
  if (!code) throw new Error(`${name}: no code at ${address}`);
  ledger.contracts[name] = { address, txHash: receipt.transactionHash, block: receipt.blockNumber.toString(), codeHash: keccak256(code), constructorArgs: args.map(String) };
  save();
  console.log(`${name}: ${address}`);
  return address;
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'deploy') {
  const verifier = await deploy('SemaphoreVerifier', semaphoreVerifierAbi as Abi, semaphoreVerifierBytecode);
  const registry = await deploy('GateRegistry', gateRegistryAbi as Abi, gateRegistryBytecode);
  await deploy('ActionGate', actionGateAbi as Abi, actionGateBytecode, [registry, verifier]);
  await deploy('ReadersChoice', readersChoiceAbi as Abi, readersChoiceBytecode, [registry, verifier, LIBRARY_ISSUER, BALLOT_CLOSES]);
} else if (command === 'fund') {
  const [to, amount] = rest;
  if (!to || !isAddress(to) || !amount) throw new Error('usage: fund <address> <tBNB>');
  await send(`fund ${to}`, { to, value: parseEther(amount) });
} else {
  throw new Error('usage: deploy | fund <address> <tBNB>');
}
console.log(`spent this ledger: ${formatEther(spent())} of ${formatEther(CEILING)} tBNB; balance ${formatEther(await client.getBalance({ address: account.address }))} tBNB`);
