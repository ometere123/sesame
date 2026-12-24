// Local EVM (anvil, chain id 97) with the real contracts, including the real SemaphoreVerifier.
import { spawn, type ChildProcess } from 'node:child_process';
import { createPublicClient, createWalletClient, defineChain, http, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { actionGateAbi, gateRegistryAbi, semaphoreVerifierAbi } from '../../../packages/contracts/generated/index.ts';
import { actionGateBytecode, gateRegistryBytecode, semaphoreVerifierBytecode } from '../../../packages/contracts/generated/bytecode.ts';

const ANVIL = new URL('../../../packages/contracts/node_modules/.bin/anvil', import.meta.url).pathname;
// Anvil's published development key. It controls nothing outside this local process.
const DEV_KEY: Hex = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

export const ARTIFACTS = {
  wasm: new URL('../../../apps/web/public/artifacts/semaphore-10.wasm', import.meta.url).pathname,
  zkey: new URL('../../../apps/web/public/artifacts/semaphore-10.zkey', import.meta.url).pathname
};

export async function startChain(port: number, extraArgs: string[] = []) {
  const url = `http://127.0.0.1:${port}`;
  const process_: ChildProcess = spawn(ANVIL, ['--chain-id', '97', '--port', String(port), '--silent', ...extraArgs], { stdio: 'ignore' });
  // A run that dies before it can tidy up must not leave a node holding the port.
  process.once('exit', () => process_.kill());
  const chain = defineChain({ id: 97, name: 'local-97', nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 }, rpcUrls: { default: { http: [url] } } });
  const publicClient = createPublicClient({ chain, transport: http(url), pollingInterval: 50 });
  for (let i = 0; ; i++) {
    try {
      await publicClient.getChainId();
      break;
    } catch (error) {
      if (i > 100) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  const account = privateKeyToAccount(DEV_KEY);
  const wallet = createWalletClient({ account, chain, transport: http(url) });

  async function deploy(abi: readonly unknown[], bytecode: Hex, args: readonly unknown[] = []): Promise<Address> {
    const hash = await wallet.deployContract({ abi, bytecode, args });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (!receipt.contractAddress) throw new Error('deployment failed');
    return receipt.contractAddress;
  }

  const verifier = await deploy(semaphoreVerifierAbi, semaphoreVerifierBytecode);
  const registry = await deploy(gateRegistryAbi, gateRegistryBytecode);
  const actionGate = await deploy(actionGateAbi, actionGateBytecode, [registry, verifier]);

  return { url, chain, publicClient, wallet, account, verifier, registry, actionGate, deploy, stop: () => process_.kill() };
}

export type LocalChain = Awaited<ReturnType<typeof startChain>>;

/** snarkjs keeps worker threads alive; end them so the test process can exit. */
export async function stopSnarkWorkers(): Promise<void> {
  await (globalThis as { curve_bn128?: { terminate(): Promise<void> } }).curve_bn128?.terminate();
}
