import { createHash } from 'node:crypto';
import { createPublicClient, http, keccak256 } from 'viem';
import { bscTestnet } from 'viem/chains';

export const DIR = 'evidence/public';
export const PUBLIC_COPY = 'apps/web/public/evidence-files';
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const rpc = createPublicClient({ chain: bscTestnet, transport: http(process.env.BSC_RPC_URL ?? 'https://bsc-testnet-rpc.publicnode.com', { retryCount: 4, timeout: 30_000 }) });

export async function receipt(hash) {
  try {
    const r = await rpc.getTransactionReceipt({ hash });
    return { status: r.status, block: Number(r.blockNumber), from: r.from, to: r.to ?? r.contractAddress, gasUsed: Number(r.gasUsed), feeWei: (r.gasUsed * r.effectiveGasPrice).toString() };
  } catch {
    return null;
  }
}

export const codeHash = async (address) => keccak256((await rpc.getCode({ address })) ?? '0x');

/** Unmasked addresses must never be published. Version strings are the only dotted quads allowed. */
export function rawIpAddresses(text) {
  const cleaned = text.replace(/"(browser|node)": ?"[^"]*"/g, '').replace(/chromium [\d.]+/g, '').replace(/Chrome\/\d+(?:\.\d+)+/g, '').replace(/127\.0\.0\.1/g, '');
  return cleaned.match(/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g) ?? [];
}
