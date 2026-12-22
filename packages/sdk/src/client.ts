/**
 * Holder-side client. Every network request goes through the strict Nym transport; the gate's
 * root, policy and snapshot hashes are read from BNB testnet by this client, never taken from
 * the API. Proofs are generated locally and the holder secret never leaves the caller.
 */
import { actionGateAbi, gateRegistryAbi } from '@saesame/contracts';
import { TransportError, type PrivacyTransport } from '@saesame/nym-transport';
import { ARTIFACT_SHA256, buildGroup, commitmentOf, proveMembership, verifySnapshot, ProofError } from '@saesame/proofs';
import {
  CHAIN_ID, documentHash, loginMessage, loginScope, policySchema, redeemMessage, redeemScope,
  type ChallengeView, type GrantView, type Policy, type RedemptionView, type ResourceView
} from '@saesame/types';
import { createPublicClient, custom, keccak256, type Address, type Hex } from 'viem';
import { SaesameError } from './errors.ts';
import { apiCaller, step, type StepListener } from './http.ts';

export interface ProofArtifactBytes {
  wasm: Uint8Array;
  zkey: Uint8Array;
}

export interface ClientConfig {
  transport: PrivacyTransport;
  apiUrl: string;
  rpcUrl: string;
  contracts: { registry: Address; actionGate: Address };
  /** This application's origin, as listed in the gate policy. */
  audience: string;
  /** Issuer addresses this application accepts. A gate from anyone else is refused. */
  trustedIssuers: readonly Address[];
  /** Loads the circuit files, normally from the application's own static hosting. */
  loadArtifacts: () => Promise<ProofArtifactBytes>;
  onStep?: StepListener;
}

export interface GateInfo {
  gateId: Hex;
  issuer: Address;
  epoch: number;
  root: bigint;
  paused: boolean;
  snapshotHash: Hex;
  policyHash: Hex;
  policy: Policy;
  blockNumber: bigint;
}

export interface ServiceHealth {
  chain: string;
  chainId: number;
  relayer: { address: Address; balanceWei: string } | null;
  issuer: Address | null;
  jobs: Array<{ name: string; last_success: number | null; runs: number }>;
}

export interface Access {
  gateId: Hex;
  capability: string;
  expiresAt: number;
  resources: GrantView['resources'];
}

/** Everything needed to submit, poll and later show one redemption. Store it before submitting. */
export interface Claim {
  gateId: Hex;
  actionId: Hex;
  epoch: number;
  nullifier: string;
  ticketSecret: Hex;
  ticketCommitment: Hex;
  points: string[];
  statusToken: string;
  operationId?: string;
}

function causeOf<T>(error: unknown, type: abstract new (...args: never[]) => T): T | undefined {
  for (let e = error; e; e = (e as { cause?: unknown }).cause) if (e instanceof type) return e;
  return undefined;
}

const hexOf = (bytes: Uint8Array): Hex => `0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
const randomHex = (length: number): Hex => hexOf(crypto.getRandomValues(new Uint8Array(length)));

async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return hexOf(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))).slice(2);
}

export function createSaesameClient(config: ClientConfig) {
  const { transport, onStep } = config;
  const api = apiCaller(transport, config.apiUrl);
  const trusted = new Set(config.trustedIssuers.map((a) => a.toLowerCase()));
  let rpcId = 0;

  const rpc = createPublicClient({
    transport: custom(
      {
        async request({ method, params }: { method: string; params?: unknown }) {
          const response = await transport.privacyFetch(config.rpcUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params: params ?? [] })
          });
          const reply = (await response.json()) as { result?: unknown; error?: { code: number; message: string; data?: unknown } };
          if (reply.error) throw Object.assign(new Error(reply.error.message), reply.error);
          return reply.result;
        }
      },
      { retryCount: 0 }
    )
  });

  let chainChecked = false;
  async function chainRead<T>(label: string, work: () => Promise<T>): Promise<T> {
    return step(onStep, 'F1', label, async () => {
      try {
        if (!chainChecked) {
          if ((await rpc.getChainId()) !== CHAIN_ID) throw new SaesameError('WRONG_CHAIN', 'The RPC endpoint is not BNB testnet.');
          chainChecked = true;
        }
        return await work();
      } catch (error) {
        if (error instanceof SaesameError) throw error;
        // viem wraps whatever the transport throws; a blocked tunnel must stay recognisable.
        const blocked = causeOf(error, TransportError);
        if (blocked) throw blocked;
        if (String((error as Error).message).includes('UnknownGate')) throw new SaesameError('NOT_FOUND', 'No such gate on chain.');
        throw new SaesameError('CHAIN_UNAVAILABLE', undefined, { cause: error });
      }
    });
  }

  async function readGate(gateId: Hex): Promise<GateInfo> {
    const chain = await chainRead('Read gate root from BNB testnet', async () => {
      const block = await rpc.getBlock({ blockTag: 'finalized' });
      const gate = await rpc.readContract({ address: config.contracts.registry, abi: gateRegistryAbi, functionName: 'getGate', args: [gateId], blockNumber: block.number });
      return { gate, blockNumber: block.number };
    });
    const { gate } = chain;
    if (!trusted.has(gate.issuer.toLowerCase())) throw new SaesameError('ISSUER_UNTRUSTED');
    const view = await step(onStep, 'F2', 'Fetch gate policy', () => api.call<{ policy: string }>(`/v1/gates/${gateId}`));
    if (documentHash(view.policy) !== gate.policyHash) {
      throw new SaesameError('POLICY_DIGEST_MISMATCH', 'The policy does not match the hash on chain.');
    }
    const policy = policySchema.parse(JSON.parse(view.policy));
    if (policy.gateId !== gateId) throw new SaesameError('POLICY_DIGEST_MISMATCH', 'The policy belongs to another gate.');
    return {
      gateId,
      issuer: gate.issuer,
      epoch: Number(gate.epoch),
      root: gate.root,
      paused: gate.paused,
      snapshotHash: gate.snapshotHash,
      policyHash: gate.policyHash,
      policy,
      blockNumber: chain.blockNumber
    };
  }

  /** Every holder downloads the identical whole group and finds itself locally. */
  async function readGroup(gate: GateInfo) {
    const text = await step(onStep, 'F3', 'Download the whole group snapshot', () => api.text(`/v1/gates/${gate.gateId}/snapshots/${gate.epoch}`));
    try {
      return verifySnapshot(text, { registry: config.contracts.registry, gateId: gate.gateId, epoch: gate.epoch, root: gate.root, snapshotHash: gate.snapshotHash });
    } catch (error) {
      if (error instanceof ProofError) throw new SaesameError(error.code, error.message);
      throw error;
    }
  }

  let artifacts: Promise<ProofArtifactBytes> | undefined;
  function loadCircuit(): Promise<ProofArtifactBytes> {
    artifacts ??= config.loadArtifacts().then(
      async (files) => {
        if ((await sha256Hex(files.wasm)) !== ARTIFACT_SHA256.wasm || (await sha256Hex(files.zkey)) !== ARTIFACT_SHA256.zkey) {
          throw new SaesameError('ARTIFACT_MISMATCH', 'The proving files do not match the pinned circuit.');
        }
        return files;
      }
    );
    artifacts.catch(() => (artifacts = undefined));
    return artifacts;
  }

  async function prove(secret: Uint8Array, group: ReturnType<typeof buildGroup>, scope: bigint, message: bigint) {
    const files = await loadCircuit();
    try {
      // snarkjs accepts in-memory files although the published types say paths.
      return await proveMembership({ secret, group, scope, message, artifacts: files as unknown as { wasm: string; zkey: string } });
    } catch (error) {
      if (error instanceof ProofError) throw new SaesameError(error.code === 'REVOKED' ? 'REVOKED' : 'BAD_PROOF', error.message);
      throw error;
    }
  }

  async function proveAccess(input: { gateId: Hex; secret: Uint8Array; onProving?: () => void }): Promise<Access> {
    const gate = await readGate(input.gateId);
    if (gate.paused) throw new SaesameError('GATE_PAUSED');
    const issued = await step(onStep, 'F2', 'Request a one-time challenge', () =>
      api.call<ChallengeView>('/v1/challenges', { body: { gateId: input.gateId, audience: config.audience, purpose: 'login' } })
    );
    if (issued.epoch !== gate.epoch) throw new SaesameError('STALE_ROOT');
    const { group } = await readGroup(gate);
    const context = {
      chainId: CHAIN_ID,
      registry: config.contracts.registry,
      gateId: input.gateId,
      epoch: gate.epoch,
      root: gate.root,
      challengeId: issued.challengeId,
      nonce: issued.nonce,
      audience: config.audience,
      expiresAt: issued.expiresAt
    };
    input.onProving?.();
    const proof = await prove(input.secret, group, loginScope(context), loginMessage(context));
    const grant = await step(onStep, 'F4', 'Verify the proof', () =>
      api.call<GrantView>('/v1/verify', { body: { gateId: input.gateId, challengeId: issued.challengeId, nonce: issued.nonce, audience: config.audience, proof } })
    );
    return { gateId: input.gateId, capability: grant.capability, expiresAt: grant.expiresAt, resources: grant.resources };
  }

  /** Returns plain text. Render it as text, never as markup. */
  const fetchResource = (access: Access, resourceId: string) =>
    step(onStep, 'F5', 'Fetch protected content', () => api.call<ResourceView>(`/v1/resources/${encodeURIComponent(resourceId)}`, { token: access.capability }));

  async function readAction(gateId: Hex, actionId: Hex) {
    const action = await chainRead('Read action state from BNB testnet', () =>
      rpc.readContract({ address: config.contracts.actionGate, abi: actionGateAbi, functionName: 'getAction', args: [gateId, actionId], blockTag: 'finalized' })
    );
    return { deadline: Number(action.deadline), capacity: action.capacity, redeemed: action.redeemed };
  }

  async function prepareClaim(input: { gateId: Hex; actionId: Hex; secret: Uint8Array; onProving?: () => void }): Promise<Claim> {
    const gate = await readGate(input.gateId);
    if (gate.paused) throw new SaesameError('GATE_PAUSED');
    const action = await readAction(input.gateId, input.actionId);
    if (action.deadline === 0) throw new SaesameError('NOT_FOUND', 'No such action.');
    if (action.deadline <= Math.floor(Date.now() / 1000)) throw new SaesameError('ACTION_CLOSED');
    if (action.redeemed >= action.capacity) throw new SaesameError('CAPACITY_REACHED');
    const { group } = await readGroup(gate);
    const ticketSecret = randomHex(32);
    const ticketCommitment = keccak256(ticketSecret);
    const context = {
      chainId: CHAIN_ID,
      actionGate: config.contracts.actionGate,
      gateId: input.gateId,
      actionId: input.actionId,
      epoch: gate.epoch,
      root: gate.root,
      ticketCommitment,
      deadline: action.deadline
    };
    input.onProving?.();
    const proof = await prove(input.secret, group, redeemScope(context), redeemMessage(context));
    return {
      gateId: input.gateId,
      actionId: input.actionId,
      epoch: gate.epoch,
      nullifier: proof.nullifier,
      ticketSecret,
      ticketCommitment,
      points: [...proof.points],
      statusToken: randomHex(32).slice(2)
    };
  }

  /** Safe to repeat with the same claim: the service returns the same operation. */
  async function submitClaim(claim: Claim): Promise<Claim & { operationId: string; status: RedemptionView['status'] }> {
    const statusHash = await sha256Hex(claim.statusToken);
    const result = await step(onStep, 'F6', 'Submit the redemption', () =>
      api.call<{ operationId: string; status: RedemptionView['status'] }>('/v1/redemptions', {
        body: {
          gateId: claim.gateId,
          actionId: claim.actionId,
          epoch: claim.epoch,
          nullifier: claim.nullifier,
          ticketCommitment: claim.ticketCommitment,
          points: claim.points,
          statusHash
        }
      })
    );
    return { ...claim, ...result };
  }

  const getRedemptionStatus = (claim: Pick<Claim, 'operationId' | 'statusToken'>) =>
    step(onStep, 'F6', 'Check redemption status', () => api.call<RedemptionView>(`/v1/redemptions/${claim.operationId}`, { token: claim.statusToken }));

  /** Confirms the ticket independently of the service, from finalized chain state. */
  async function isTicketOnChain(claim: Pick<Claim, 'gateId' | 'actionId' | 'nullifier' | 'ticketCommitment'>): Promise<boolean> {
    const ticket = await chainRead('Confirm the ticket on BNB testnet', () =>
      rpc.readContract({
        address: config.contracts.actionGate,
        abi: actionGateAbi,
        functionName: 'ticketOf',
        args: [claim.gateId, claim.actionId, BigInt(claim.nullifier)],
        blockTag: 'finalized'
      })
    );
    return ticket === claim.ticketCommitment;
  }

  /** Enrolment tells the issuer that this invitation now has this commitment. */
  const enroll = (input: { invite: string; secret: Uint8Array }) =>
    step(onStep, 'F2', 'Enrol with an invitation', () =>
      api.call<{ gateId: Hex; status: 'awaiting-issuer-publication' }>('/v1/enrollments', { body: { invite: input.invite, commitment: commitmentOf(input.secret).toString() } })
    );

  /** Public service status, fetched through the same tunnel. Informational only, never an authority. */
  const getServiceHealth = () => step(onStep, 'F2', 'Read service health', () => api.call<ServiceHealth>('/v1/health'));

  return {
    getServiceHealth,
    connect: () => transport.connect(),
    disconnect: () => transport.disconnect(),
    get status() {
      return transport.status;
    },
    readGate,
    readGroup,
    readAction,
    proveAccess,
    fetchResource,
    prepareClaim,
    submitClaim,
    getRedemptionStatus,
    isTicketOnChain,
    enroll
  };
}

export type SaesameClient = ReturnType<typeof createSaesameClient>;
