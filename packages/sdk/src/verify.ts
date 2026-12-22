/**
 * Verifies a membership proof against BNB testnet, for a server that does not want to trust the
 * Saesame service. It reads the current root from GateRegistry, rebuilds what the proof must be
 * bound to from its own values, and asks the deployed Semaphore verifier. It never calls the
 * service. If the chain cannot be read, nothing is accepted.
 *
 * This runs on your server, so its RPC requests are your server's traffic, not the member's.
 */
import { gateRegistryAbi, semaphoreVerifierAbi } from '@saesame/contracts';
import { fieldHash, loginMessage, loginScope, TREE_DEPTH, CHAIN_ID } from '@saesame/types';
import { createPublicClient, http, type Address, type Hex } from 'viem';
import { z } from 'zod';
import { SaesameError } from './errors.ts';

/** What the member's proof must be bound to. Issue one per attempt. */
export interface MembershipRequest {
  gateId: Hex;
  challengeId: Hex;
  nonce: Hex;
  /** Your application's origin. A proof made for another origin does not verify here. */
  audience: string;
  /** Unix time in seconds. */
  expiresAt: number;
}

/** A proof of membership, made by `client.presentMembership`. Holds nothing that names the member. */
export interface Presentation extends MembershipRequest {
  epoch: number;
  /** Randomness the member chose for this proof alone. */
  holderNonce: Hex;
  nullifier: string;
  points: string[];
}

/** What a successful verification established. */
export interface VerifiedMembership {
  gateId: Hex;
  issuer: Address;
  epoch: number;
  policyHash: Hex;
  /** Different for every proof, so it cannot be used to recognise a returning member. */
  nullifier: string;
}

export interface VerifierConfig {
  rpcUrl: string;
  /** Deployed GateRegistry and SemaphoreVerifier. */
  contracts: { registry: Address; verifier: Address };
  /** Your application's origin, exactly as members' clients are configured. */
  audience: string;
  /** Only gates of these issuers count. Anyone can create a gate, so this is required. */
  trustedIssuers: readonly Address[];
  /** Narrows further, for example to your own gate ids or a policy hash. */
  acceptGate?: (gate: { gateId: Hex; issuer: Address; policyHash: Hex }) => boolean;
  /** Longest lifetime accepted for a request. Default 180 seconds. */
  maxLifetimeSeconds?: number;
  /** Replace how the RPC is reached. */
  fetchFn?: typeof fetch;
}

const hex32 = z.string().regex(/^0x[0-9a-f]{64}$/);
const decimal = z.string().regex(/^(0|[1-9][0-9]{0,77})$/);
const presentationSchema = z.strictObject({
  gateId: hex32,
  challengeId: hex32,
  nonce: hex32,
  audience: z.string().min(1).max(200),
  expiresAt: z.number().int().positive(),
  epoch: z.number().int().positive(),
  holderNonce: hex32,
  nullifier: decimal,
  points: z.array(decimal).length(8)
});

const random32 = (): Hex => `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

export function createSaesameVerifier(config: VerifierConfig) {
  const trusted = new Set(config.trustedIssuers.map((a) => a.toLowerCase()));
  if (trusted.size === 0) throw new SaesameError('NOT_CONFIGURED', 'Name at least one trusted issuer.');
  const lifetime = config.maxLifetimeSeconds ?? 180;
  const chain = createPublicClient({
    transport: http(config.rpcUrl, { timeout: 8_000, retryCount: 1, ...(config.fetchFn ? { fetchFn: config.fetchFn } : {}) })
  });
  const now = () => Math.floor(Date.now() / 1000);

  async function read<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (cause) {
      if (String((cause as Error).message).includes('UnknownGate')) throw new SaesameError('NOT_FOUND', 'No such gate on chain.');
      throw new SaesameError('CHAIN_UNAVAILABLE', undefined, { cause });
    }
  }

  /** A fresh request for one member to answer. Keep it, and pass it back to `verify` once. */
  function createRequest(gateId: Hex): MembershipRequest {
    return { gateId, challengeId: random32(), nonce: random32(), audience: config.audience, expiresAt: now() + lifetime };
  }

  /**
   * Accepts a presentation or throws. With `request`, the presentation must answer exactly that
   * request: delete it after one call and nothing can be replayed. Without it, the check keeps no
   * state, and whoever holds a presentation can show it again until it expires, so use that only
   * where seeing it twice does no harm.
   */
  async function verify(input: unknown, options: { request?: MembershipRequest } = {}): Promise<VerifiedMembership> {
    const parsed = presentationSchema.safeParse(input);
    if (!parsed.success) throw new SaesameError('INVALID_REQUEST');
    const p = parsed.data as Presentation;
    const expected = options.request;
    if (expected && (['gateId', 'challengeId', 'nonce', 'audience', 'expiresAt'] as const).some((k) => p[k] !== expected[k])) {
      throw new SaesameError('INVALID_CHALLENGE', 'The proof answers a different request.');
    }
    if (p.audience !== config.audience) throw new SaesameError('FORBIDDEN', 'The proof was made for another application.');
    if (p.expiresAt <= now() || p.expiresAt > now() + lifetime + 30) throw new SaesameError('INVALID_CHALLENGE');

    const block = await read(() => chain.getBlock({ blockTag: 'finalized' }));
    if ((await read(() => chain.getChainId())) !== CHAIN_ID) throw new SaesameError('CHAIN_UNAVAILABLE', 'The RPC endpoint is not BNB testnet.');
    const gate = await read(() =>
      chain.readContract({ address: config.contracts.registry, abi: gateRegistryAbi, functionName: 'getGate', args: [p.gateId], blockNumber: block.number })
    );
    if (!trusted.has(gate.issuer.toLowerCase())) throw new SaesameError('ISSUER_UNTRUSTED');
    if (config.acceptGate && !config.acceptGate({ gateId: p.gateId, issuer: gate.issuer, policyHash: gate.policyHash })) {
      throw new SaesameError('FORBIDDEN', 'This gate is not accepted here.');
    }
    if (gate.paused) throw new SaesameError('GATE_PAUSED');
    if (Number(gate.epoch) !== p.epoch) throw new SaesameError('STALE_ROOT');

    const context = {
      chainId: CHAIN_ID,
      registry: config.contracts.registry,
      gateId: p.gateId,
      epoch: p.epoch,
      root: gate.root,
      challengeId: p.challengeId,
      nonce: p.nonce,
      holderNonce: p.holderNonce,
      audience: p.audience,
      expiresAt: p.expiresAt
    };
    const [a0, a1, b00, b01, b10, b11, c0, c1] = p.points.map(BigInt) as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
    const valid = await read(() =>
      chain.readContract({
        address: config.contracts.verifier,
        abi: semaphoreVerifierAbi,
        functionName: 'verifyProof',
        args: [[a0, a1], [[b00, b01], [b10, b11]], [c0, c1], [gate.root, BigInt(p.nullifier), fieldHash(loginMessage(context)), fieldHash(loginScope(context))], BigInt(TREE_DEPTH)],
        blockNumber: block.number
      })
    );
    if (!valid) throw new SaesameError('BAD_PROOF');
    return { gateId: p.gateId, issuer: gate.issuer, epoch: p.epoch, policyHash: gate.policyHash, nullifier: p.nullifier };
  }

  return { createRequest, verify };
}

export type SaesameVerifier = ReturnType<typeof createSaesameVerifier>;
export { SaesameError };
