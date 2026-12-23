/**
 * The only JSON-RPC requests the relay forwards: what the Saesame relayer needs to put a
 * transaction on chain and follow it to finality. Anything else is refused, so the relay is not
 * an open proxy and cannot be used to send anyone else's transaction.
 */
import { isAddressEqual, parseTransaction, recoverTransactionAddress, type Address, type Hex, type TransactionSerialized } from 'viem';
import { z } from 'zod';
import { CHAIN_ID, CONTRACTS, RELAYERS } from './config.ts';

export interface Targets {
  relayers: readonly Address[];
  contracts: { registry: Address; actionGate: Address; verifier: Address };
}

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/).max(12_000);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const block = z.union([z.enum(['latest', 'finalized', 'pending', 'safe']), z.string().regex(/^0x[0-9a-fA-F]{1,16}$/)]);

const same = (a: string, b: Address) => isAddressEqual(a.toLowerCase() as Address, b.toLowerCase() as Address);

export const rpcRequest = z.strictObject({
  jsonrpc: z.literal('2.0'),
  id: z.number().int(),
  method: z.string().max(40),
  params: z.array(z.unknown()).max(3).optional()
});
export type RpcRequest = z.infer<typeof rpcRequest>;

/**
 * One request, or a few in one JSON-RPC batch so that a transaction's checks cost one mixnet round
 * trip. A batch is forwarded only if every entry would be on its own.
 */
export const rpcBody = z.union([rpcRequest, z.array(rpcRequest).min(1).max(8)]);

/** The gate for the listed relayers and one deployment. The deployed relay uses the values in config. */
export function createPolicy({ relayers, contracts }: Targets) {
  const oneOf = (list: readonly Address[]) => address.refine((a) => list.some((c) => same(a, c)));
  const contract = oneOf([contracts.registry, contracts.actionGate, contracts.verifier]);
  const writable = oneOf([contracts.registry, contracts.actionGate]);
  const relayer = oneOf(relayers);
  const call = z.strictObject({ from: relayer.optional(), to: contract, data: hex });
  const methods: Record<string, z.ZodType> = {
    eth_chainId: z.tuple([]),
    eth_gasPrice: z.tuple([]),
    eth_getBlockByNumber: z.tuple([block, z.literal(false)]),
    eth_getCode: z.tuple([contract, block]),
    eth_call: z.tuple([call, block]),
    eth_estimateGas: z.union([z.tuple([call]), z.tuple([call, block])]),
    eth_getBalance: z.tuple([relayer, block]),
    eth_getTransactionCount: z.tuple([relayer, block]),
    eth_getTransactionReceipt: z.tuple([hash]),
    eth_sendRawTransaction: z.tuple([hex]),
    pm_isSponsorable: z.tuple([z.strictObject({ from: relayer, to: writable, value: z.literal('0x0'), data: hex, gas: hex })])
  };

  /** A signed transaction one of the relayers itself made, on testnet, to a Saesame contract, moving no value. */
  async function isRelayerTransaction(raw: Hex): Promise<boolean> {
    try {
      const tx = parseTransaction(raw);
      if (tx.chainId !== CHAIN_ID || !tx.to || !writable.safeParse(tx.to).success || (tx.value ?? 0n) !== 0n) return false;
      const sender = await recoverTransactionAddress({ serializedTransaction: raw as TransactionSerialized });
      return relayers.some((listed) => same(sender, listed));
    } catch {
      return false;
    }
  }

  async function allowed(request: RpcRequest): Promise<boolean> {
    const shape = Object.hasOwn(methods, request.method) ? methods[request.method] : undefined;
    const params = request.params ?? [];
    if (!shape?.safeParse(params).success) return false;
    return request.method !== 'eth_sendRawTransaction' || isRelayerTransaction(params[0] as Hex);
  }

  return { allowed, isRelayerTransaction };
}

/** What goes to the gas sponsor and not to the node: the question, and a transaction that offers no fee. */
export function forSponsor(request: RpcRequest): boolean {
  if (request.method === 'pm_isSponsorable') return true;
  return request.method === 'eth_sendRawTransaction' && (parseTransaction(request.params![0] as Hex).gasPrice ?? 0n) === 0n;
}

export const { allowed, isRelayerTransaction } = createPolicy({ relayers: RELAYERS, contracts: CONTRACTS });
