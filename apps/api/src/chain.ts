/**
 * Read side of BNB testnet. Every security decision uses one pinned finalized block, after
 * checking chain id and deployed bytecode. Any disagreement or RPC error closes access.
 */
import { BaseError, createPublicClient, createTransport, http, HttpRequestError, keccak256, isAddress, TimeoutError, type Address, type Hex, type PublicClient, type Transport } from 'viem';
import { bscTestnet } from 'viem/chains';
import { actionGateAbi, gateRegistryAbi, semaphoreVerifierAbi } from '@saesame/contracts';
import { CHAIN_ID, TREE_DEPTH } from '@saesame/types';
import { ApiError, type Env } from './env.ts';

export interface Contracts {
  registry: Address;
  actionGate: Address;
  verifier: Address;
}

export function contractsOf(env: Env): Contracts {
  const { GATE_REGISTRY_ADDRESS: registry, ACTION_GATE_ADDRESS: actionGate, SEMAPHORE_VERIFIER_ADDRESS: verifier } = env;
  if (!isAddress(registry ?? '') || !isAddress(actionGate ?? '') || !isAddress(verifier ?? '')) throw new ApiError('NOT_CONFIGURED');
  return { registry: registry as Address, actionGate: actionGate as Address, verifier: verifier as Address };
}

export function rpc(env: Env): PublicClient {
  if (!env.BSC_TESTNET_RPC_URL) throw new ApiError('NOT_CONFIGURED');
  return createPublicClient({
    chain: bscTestnet,
    // The public testnet endpoint sometimes refuses bursts. A few spaced retries, then closed.
    transport: http(env.BSC_TESTNET_RPC_URL, { timeout: 8_000, retryCount: 3, retryDelay: 300 }),
    batch: { multicall: false }
  });
}

export type RelayerRoute = 'mixnet' | 'direct';

export function relayerRoute(env: Env): RelayerRoute {
  const route = env.RELAYER_RPC_ROUTE || 'direct';
  // A misspelt setting must not quietly become the direct route.
  if (route !== 'mixnet' && route !== 'direct') throw new ApiError('NOT_CONFIGURED');
  return route;
}

/** The configured relays. Every one of them carries calls through Nym; nothing else belongs here. */
export function relayUrls(env: Env): string[] {
  const urls = (env.RELAY_URL ?? '').split(',').map((url) => url.trim()).filter(Boolean);
  if (!urls.length || !urls.every((url) => url.startsWith('https://')) || !env.RELAY_TOKEN) throw new ApiError('NOT_CONFIGURED');
  return urls;
}

/** The relay that answered last, tried first by this isolate. */
let goodRelay = 0;

/**
 * Sends to one relay and, if it cannot be reached or has no tunnel, to the next. An answer from the
 * chain node, an error included, is final. When no relay answers the call fails: there is no other
 * route. Sending the same call twice is safe, because reads change nothing and a signed transaction
 * is one transaction however often it is sent.
 */
function throughRelays(urls: string[], token: string): Transport {
  // The relay retries through a fresh tunnel itself, so no retry here, and a long wait when there is
  // no other relay to turn to. Calls made together go as one batch: one mixnet round trip.
  const timeout = urls.length > 1 ? 50_000 : 110_000;
  const transports = urls.map((url) => http(url, { batch: { batchSize: 8 }, timeout, retryCount: 0, fetchOptions: { headers: { authorization: `Bearer ${token}` } } }));
  return (config) => {
    const relays = transports.map((transport) => transport({ ...config, retryCount: 0 }));
    return createTransport({
      key: 'relays',
      name: 'Nym relays',
      type: 'relays',
      retryCount: 0,
      timeout: 0,
      async request(args) {
        const start = goodRelay % relays.length;
        for (let i = 0; ; i++) {
          const at = (start + i) % relays.length;
          try {
            const answer = await relays[at]!.request(args);
            goodRelay = at;
            return answer as never;
          } catch (error) {
            const unreached = error instanceof BaseError && error.walk((e) => e instanceof HttpRequestError || e instanceof TimeoutError);
            if (!unreached || i + 1 >= relays.length) throw error;
          }
        }
      }
    });
  };
}

/**
 * The relayer's connection to the chain: everything between simulating a transaction and seeing
 * it final. With 'mixnet' it goes to the relays, which carry it through Nym. There is no other
 * way out: if every relay or its tunnel is down, operations wait.
 *
 * Reads that decide who gets access do not use this; they read the RPC themselves (`rpc`).
 */
export function relayerRpc(env: Env): PublicClient {
  if (relayerRoute(env) === 'direct') return rpc(env);
  return createPublicClient({ chain: bscTestnet, transport: throughRelays(relayUrls(env), env.RELAY_TOKEN!), batch: { multicall: false } });
}

/** Wraps RPC failures so callers cannot confuse "unreachable" with "false". */
export async function read<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('CHAIN_UNAVAILABLE');
  }
}

let identityCheckedAt = 0;
let identityKey = '';

export async function assertDeploymentIdentity(env: Env, client: PublicClient): Promise<Contracts> {
  const contracts = contractsOf(env);
  const key = `${env.CONTRACT_CODE_HASHES}|${contracts.registry}|${contracts.actionGate}|${contracts.verifier}`;
  if (key === identityKey && Date.now() - identityCheckedAt < 300_000) return contracts;
  const expected = new Map(
    (env.CONTRACT_CODE_HASHES ?? '').split(',').map((pair) => pair.split('=') as [string, string])
  );
  const names = ['registry', 'actionGate', 'verifier'] as const;
  const [chainId, ...codes] = await read(Promise.all([client.getChainId(), ...names.map((name) => client.getCode({ address: contracts[name] }))]));
  if (chainId !== CHAIN_ID) throw new ApiError('CHAIN_UNAVAILABLE');
  for (const [i, name] of names.entries()) {
    const code = codes[i] as Hex | undefined;
    if (!code || keccak256(code) !== expected.get(name)) throw new ApiError('NOT_CONFIGURED');
  }
  identityKey = key;
  identityCheckedAt = Date.now();
  return contracts;
}

export interface GateState {
  blockNumber: bigint;
  issuer: Address;
  epoch: number;
  paused: boolean;
  root: bigint;
  snapshotHash: Hex;
  policyHash: Hex;
  nonce: bigint;
}

export async function finalizedGate(env: Env, client: PublicClient, gateId: Hex): Promise<GateState> {
  const { registry } = await assertDeploymentIdentity(env, client);
  const block = await read(client.getBlock({ blockTag: 'finalized' }));
  let gate;
  try {
    gate = await client.readContract({ address: registry, abi: gateRegistryAbi, functionName: 'getGate', args: [gateId], blockNumber: block.number });
  } catch (error) {
    if (String((error as Error).message).includes('UnknownGate')) throw new ApiError('NOT_FOUND');
    throw new ApiError('CHAIN_UNAVAILABLE');
  }
  return {
    blockNumber: block.number,
    issuer: gate.issuer,
    epoch: Number(gate.epoch),
    paused: gate.paused,
    root: gate.root,
    snapshotHash: gate.snapshotHash,
    policyHash: gate.policyHash,
    nonce: gate.nonce
  };
}

/** `signals` must be derived by the caller from its own state. */
export async function verifyProofOnChain(
  env: Env,
  client: PublicClient,
  blockNumber: bigint,
  points: { a: readonly [bigint, bigint]; b: readonly (readonly [bigint, bigint])[]; c: readonly [bigint, bigint] },
  signals: readonly [bigint, bigint, bigint, bigint]
): Promise<boolean> {
  const { verifier } = contractsOf(env);
  const b = points.b as readonly [readonly [bigint, bigint], readonly [bigint, bigint]];
  return read(
    client.readContract({
      address: verifier,
      abi: semaphoreVerifierAbi,
      functionName: 'verifyProof',
      args: [points.a, b, points.c, signals, BigInt(TREE_DEPTH)],
      blockNumber
    })
  );
}

export async function actionState(env: Env, client: PublicClient, gateId: Hex, actionId: Hex, blockNumber: bigint) {
  const { actionGate } = contractsOf(env);
  const action = await read(
    client.readContract({ address: actionGate, abi: actionGateAbi, functionName: 'getAction', args: [gateId, actionId], blockNumber })
  );
  return { deadline: Number(action.deadline), capacity: action.capacity, redeemed: action.redeemed };
}
