// Tokens and a contract wallet on the local chain, compiled from packages/contracts/test/mocks.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Address, Hex } from 'viem';
import type { LocalChain } from './chain.ts';

const contracts = fileURLToPath(new URL('../../../packages/contracts', import.meta.url));

export async function holdings(chain: LocalChain) {
  const out = mkdtempSync(join(tmpdir(), 'saesame-mocks-'));
  let artifact: (name: string) => { abi: readonly unknown[]; bytecode: Hex };
  try {
    execFileSync('pnpm', ['exec', 'forge', 'build', 'test/mocks/Holdings.sol', '--out', join(out, 'out'), '--cache-path', join(out, 'cache')], { cwd: contracts, stdio: 'pipe' });
    const read = new Map(['TestCoin', 'TestCollectible', 'TestItems', 'TestContractWallet'].map((name) => {
      const { abi, bytecode } = JSON.parse(readFileSync(join(out, `out/Holdings.sol/${name}.json`), 'utf8')) as { abi: readonly unknown[]; bytecode: { object: Hex } };
      return [name, { abi, bytecode: bytecode.object }] as const;
    }));
    artifact = (name) => read.get(name)!;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  const make = async (name: string, args: readonly unknown[] = []) => {
    const { abi, bytecode } = artifact(name);
    const address = await chain.deploy(abi, bytecode, args);
    return {
      address,
      mint: async (...params: readonly unknown[]) => {
        const hash = await chain.wallet.writeContract({ address, abi, functionName: 'mint', args: params } as never);
        await chain.publicClient.waitForTransactionReceipt({ hash });
      }
    };
  };
  const [coin, collectible, items] = [await make('TestCoin'), await make('TestCollectible'), await make('TestItems')];
  return {
    coin,
    collectible,
    items,
    contractWallet: async (owner: Address) => (await make('TestContractWallet', [owner])).address,
    /** Sets an account's tBNB. */
    fund: (address: Address, wei: bigint) => chain.publicClient.request({ method: 'anvil_setBalance' as never, params: [address, `0x${wei.toString(16)}`] as never }),
    /** So that what was just done is in a finalized block. */
    settle: () => chain.publicClient.request({ method: 'anvil_mine' as never, params: ['0x4'] as never })
  };
}
