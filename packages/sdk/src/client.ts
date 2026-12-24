/**
 * Holder-side client. Every network request goes through the strict Nym transport; the gate's
 * root, policy and snapshot hashes are read from BNB testnet by this client, never taken from
 * the API. Proofs are generated locally and the holder secret never leaves the caller.
 */
import { actionGateAbi, gateRegistryAbi } from '@saesame/contracts';
import { TransportError, type PrivacyTransport } from '@saesame/nym-transport';
import { ARTIFACT_SHA256, buildGroup, commitmentOf, proveMembership, verifySnapshot, ProofError } from '@saesame/proofs';
import {
  CHAIN_ID, claimStage, contractMessage, contractScope, documentHash, doorMessage, doorScope, LOGIN_PROTOCOL, monthOf, WALLET_MESSAGE_SECONDS, walletMessage, loginMessage, loginScope, placeholderCommitment, policySchema, recount, redeemMessage, redeemScope, voteTicket,
  type ChallengeView, type ClaimStage, type DoorPassView, type DoorView, type WalletChallengeView, type WalletRule, type GrantView, type OpenVote, type Policy, type VoteOpening, type VotesView, type RedemptionView, type ResourceView
} from '@saesame/types';
import { createPublicClient, keccak256, type Address, type Hex, type PublicClient } from 'viem';
import { SaesameError } from './errors.ts';
import { apiCaller, step, type StepListener } from './http.ts';
import { nymRpcTransport } from './nym-rpc.ts';
import type { MembershipRequest, Presentation } from './verify.ts';

/** The Semaphore circuit files. Their hashes are checked before use. */
export interface ProofArtifactBytes {
  /** The witness generator. */
  wasm: Uint8Array;
  /** The proving key. */
  zkey: Uint8Array;
}

/** Everything a holder client trusts. None of it is fetched from the service. */
export interface ClientConfig {
  /** The strict Nym transport. Every request this client makes goes through it. */
  transport: PrivacyTransport;
  /** Base URL of the gate service. Its origin must be on the transport allowlist. */
  apiUrl: string;
  /** BNB testnet JSON-RPC endpoint. Its origin must be on the transport allowlist. */
  rpcUrl: string;
  /** Deployed GateRegistry and ActionGate addresses. */
  contracts: { registry: Address; actionGate: Address };
  /** This application's origin, as listed in the gate policy. */
  audience: string;
  /** Issuer addresses this application accepts. A gate from anyone else is refused. */
  trustedIssuers: readonly Address[];
  /** Loads the circuit files, normally from the application's own static hosting. */
  loadArtifacts: () => Promise<ProofArtifactBytes>;
  /** Observes each protected step and its duration. Never receives identifiers or payloads. */
  onStep?: StepListener;
}

/** A gate as read from finalized chain state, with its policy checked against the anchored hash. */
export interface GateInfo {
  /** Gate identifier. */
  gateId: Hex;
  /** The address that controls membership. It must be one of the trusted issuers. */
  issuer: Address;
  /** Increases with every membership change. */
  epoch: number;
  /** Current membership root. Proofs must be built against exactly this value. */
  root: bigint;
  /** A paused gate grants nothing. */
  paused: boolean;
  /** Hash of the group snapshot for this epoch. */
  snapshotHash: Hex;
  /** Hash of the canonical policy bytes. */
  policyHash: Hex;
  /** Audiences, resources, actions and the issuer statement. */
  policy: Policy;
  /** The finalized block the values were read at. */
  blockNumber: bigint;
  /** The Telegram group members can join. The service says so; it is not on the chain. */
  door: DoorView | null;
  /** What a BNB wallet has to hold to join, or null where joining needs an invitation. */
  wallet: WalletRule | null;
}

/** Permission for one Telegram account, for one month. Made in this browser. */
export interface DoorPass {
  /** Opens the bot in Telegram with the pass. Whoever opens it first uses it up, so keep it private. */
  url: string;
  /** Unix time in seconds. */
  expiresAt: number;
  /** The UTC month it is for, for example 202612. */
  month: number;
}

/** The answer of checkMembership. */
export interface MembershipCheck {
  /** The gate as read from BNB testnet. */
  gate: GateInfo;
  /** The credential is in the current group. */
  member: boolean;
  /** Credentials in the current group. A small group hides its members less well. */
  size: number;
}

/** Public status of the service. Informational only. */
export interface ServiceHealth {
  /** Result of the deployment identity check. */
  chain: string;
  /** Chain the service is bound to. */
  chainId: number;
  /** Address of the first relayer key. */
  relayer: Address | null;
  /** Addresses of every relayer key. Missing from older services. */
  relayers?: Address[];
  /** Issuer address the service signs with. */
  issuer: Address | null;
  /** Last success and run count of each scheduled job. */
  jobs: Array<{ name: string; last_success: number | null; runs: number }>;
}

/** A proof for a contract built on SaesameGated, in the shape of its MemberProof struct. */
export interface ContractProof {
  gateId: Hex;
  epoch: number;
  nullifier: string;
  points: string[];
}

/** A verified, short-lived grant. */
export interface Access {
  /** The gate this grant is for. */
  gateId: Hex;
  /** Short-lived signed grant. Send it only through the transport. */
  capability: string;
  /** Unix time in seconds. */
  expiresAt: number;
  /** What this grant may read. */
  resources: GrantView['resources'];
}

/** Everything needed to submit, poll and later show one redemption. Store it before submitting. */
export interface Claim {
  /** Gate of the action. */
  gateId: Hex;
  /** The action being redeemed. */
  actionId: Hex;
  /** Epoch the proof was built for. */
  epoch: number;
  /** Stable per credential and action. Public once redeemed. */
  nullifier: string;
  /** Your proof that the ticket is yours. Keep it private. */
  ticketSecret: Hex;
  /** Hash of the ticket secret. Recorded on chain. */
  ticketCommitment: Hex;
  /** The Groth16 proof. */
  points: string[];
  /** Random token needed to read the status of this redemption. */
  statusToken: string;
  /** Set once the service accepted the claim. */
  operationId?: string;
  /** What the ticket seals, if the action is a question. Sent with the claim, published when the question closes. */
  vote?: VoteOpening;
}

/** Where a claim stands, with what this browser has checked itself. */
export interface ClaimProgress extends RedemptionView {
  stage: ClaimStage;
  /** This browser read the ticket back from the finalized contract. */
  onChain: boolean;
}

/** A question with the votes on chain and, once it has closed, their openings. */
export interface VoteList {
  gateId: Hex;
  actionId: Hex;
  choices: string[];
  /** Unix time in seconds. */
  closesAt: number;
  /** Votes recorded by the contract. */
  cast: number;
  votes: OpenVote[] | null;
}

/** What a recount against the chain found. */
export interface Recount {
  /** Valid votes for each option, in the order of `choices`. */
  counts: number[];
  /** Nullifiers in the list that are repeated, or whose ticket on chain seals something else. */
  wrong: string[];
  /** Votes on chain without a valid opening. */
  missing: number;
  /** Nothing wrong and nothing missing. */
  ok: boolean;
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

/** Creates a holder client. Every failure throws and grants nothing. */
export function createSaesameClient(config: ClientConfig) {
  const { transport, onStep } = config;
  const api = apiCaller(transport, config.apiUrl);
  const trusted = new Set(config.trustedIssuers.map((a) => a.toLowerCase()));

  const rpc = createPublicClient({ transport: nymRpcTransport(transport, config.rpcUrl) });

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

  /** Reads root, policy and snapshot hashes from the chain (F1), then fetches the policy and checks it (F2). */
  async function readGate(gateId: Hex): Promise<GateInfo> {
    const chain = await chainRead('Read gate root from BNB testnet', async () => {
      const block = await rpc.getBlock({ blockTag: 'finalized' });
      const gate = await rpc.readContract({ address: config.contracts.registry, abi: gateRegistryAbi, functionName: 'getGate', args: [gateId], blockNumber: block.number });
      return { gate, blockNumber: block.number };
    });
    const { gate } = chain;
    if (!trusted.has(gate.issuer.toLowerCase())) throw new SaesameError('ISSUER_UNTRUSTED');
    const view = await step(onStep, 'F2', 'Fetch gate policy', () => api.call<{ policy: string; door?: DoorView | null; wallet?: WalletRule | null }>(`/v1/gates/${gateId}`));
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
      blockNumber: chain.blockNumber,
      door: view.door ?? null,
      wallet: view.wallet ?? null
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

  /** Proves membership locally and exchanges the proof for a short access grant (F1 to F4). */
  async function proveAccess(input: { gateId: Hex; secret: Uint8Array; onProving?: () => void }): Promise<Access> {
    const gate = await readGate(input.gateId);
    if (gate.paused) throw new SaesameError('GATE_PAUSED');
    const issued = await step(onStep, 'F2', 'Request a one-time challenge', () =>
      api.call<ChallengeView>('/v1/challenges', { body: { gateId: input.gateId, audience: config.audience, purpose: 'login', protocol: LOGIN_PROTOCOL } })
    );
    if (issued.epoch !== gate.epoch) throw new SaesameError('STALE_ROOT');
    const { group } = await readGroup(gate);
    // Chosen here, used for this proof only and never stored. Whatever the service repeats, the
    // scope and so the nullifier are new, and two logins cannot be linked by them.
    const holderNonce = randomHex(32);
    const context = {
      holderNonce,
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
      api.call<GrantView>('/v1/verify', { body: { gateId: input.gateId, challengeId: issued.challengeId, nonce: issued.nonce, holderNonce, audience: config.audience, proof } })
    );
    return { gateId: input.gateId, capability: grant.capability, expiresAt: grant.expiresAt, resources: grant.resources };
  }

  /**
   * Proves membership for the group's Telegram chat and returns a link that lets one account in for
   * this month. The pass is made here and only its hash is sent. Until it is used, calling this
   * again replaces it; after that the service answers DOOR_USED until next month.
   */
  async function openDoor(input: { gateId: Hex; secret: Uint8Array; onProving?: () => void }): Promise<DoorPass> {
    const gate = await readGate(input.gateId);
    if (gate.paused) throw new SaesameError('GATE_PAUSED');
    if (!gate.door) throw new SaesameError('NOT_FOUND', 'This gate has no Telegram group.');
    const { id: doorId, bot, month } = gate.door;
    // The month decides the nullifier, so the service may not choose just any. A day allows for clocks.
    const today = Math.floor(Date.now() / 1000);
    if (![today - 86_400, today, today + 86_400].some((t) => monthOf(t) === month)) throw new SaesameError('INVALID_CHALLENGE', 'The clock of this device or of the service is wrong.');
    if (!/^0x[0-9a-f]{64}$/.test(doorId) || !/^[A-Za-z0-9_]{4,32}$/.test(bot)) throw new SaesameError('INTERNAL');
    const { group } = await readGroup(gate);
    const pass = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    const passHash = await sha256Hex(pass);
    const context = { chainId: CHAIN_ID, registry: config.contracts.registry, gateId: input.gateId, doorId, month };
    input.onProving?.();
    const proof = await prove(input.secret, group, doorScope(context), doorMessage({ ...context, epoch: gate.epoch, root: gate.root, passHash: `0x${passHash}` }));
    const { expiresAt } = await step(onStep, 'F4', 'Verify the proof', () => api.call<DoorPassView>(`/v1/doors/${doorId}/passes`, { body: { gateId: input.gateId, month, epoch: gate.epoch, passHash, proof } }));
    return { url: `https://t.me/${bot}?start=${pass}`, expiresAt, month };
  }

  /**
   * Proves membership to an application that checks it itself with `@saesame/sdk/verify`; the
   * service is not asked. Pass the request that application issued. Without one, the client makes
   * its own, valid for two minutes, which only a verifier that accepts that will take.
   */
  async function presentMembership(input: { gateId: Hex; secret: Uint8Array; request?: MembershipRequest; onProving?: () => void }): Promise<Presentation> {
    const request = input.request ?? { gateId: input.gateId, challengeId: randomHex(32), nonce: randomHex(32), audience: config.audience, expiresAt: Math.floor(Date.now() / 1000) + 120 };
    // A request for another origin would let one application collect proofs that pass at another.
    if (request.gateId !== input.gateId || request.audience !== config.audience) throw new SaesameError('FORBIDDEN', 'The request is for another application or gate.');
    if (request.expiresAt <= Math.floor(Date.now() / 1000)) throw new SaesameError('INVALID_CHALLENGE');
    const gate = await readGate(input.gateId);
    if (gate.paused) throw new SaesameError('GATE_PAUSED');
    const { group } = await readGroup(gate);
    const holderNonce = randomHex(32);
    const context = { holderNonce, chainId: CHAIN_ID, registry: config.contracts.registry, gateId: input.gateId, epoch: gate.epoch, root: gate.root, challengeId: request.challengeId, nonce: request.nonce, audience: request.audience, expiresAt: request.expiresAt };
    input.onProving?.();
    const proof = await prove(input.secret, group, loginScope(context), loginMessage(context));
    return { ...request, epoch: gate.epoch, holderNonce, nullifier: proof.nullifier, points: [...proof.points] };
  }

  /**
   * Proves membership to a contract built on SaesameGated. `context` names the action and
   * `payload` is what you are choosing: whoever sends the transaction can change neither.
   */
  async function presentToContract(input: { gateId: Hex; secret: Uint8Array; contract: Address; context: Hex; payload: Hex; onProving?: () => void }): Promise<ContractProof> {
    const gate = await readGate(input.gateId);
    if (gate.paused) throw new SaesameError('GATE_PAUSED');
    const { group } = await readGroup(gate);
    const at = { chainId: CHAIN_ID, contract: input.contract, gateId: input.gateId, context: input.context };
    input.onProving?.();
    const proof = await prove(input.secret, group, contractScope(at), contractMessage({ ...at, epoch: gate.epoch, root: gate.root, payload: input.payload }));
    return { gateId: input.gateId, epoch: gate.epoch, nullifier: proof.nullifier, points: [...proof.points] };
  }

  /** Returns plain text. Render it as text, never as markup. */
  const fetchResource = (access: Access, resourceId: string) =>
    step(onStep, 'F5', 'Fetch protected content', () => api.call<ResourceView>(`/v1/resources/${encodeURIComponent(resourceId)}`, { token: access.capability }));

  /** Reads an action’s deadline, capacity and redemption count from the chain (F1). */
  async function readAction(gateId: Hex, actionId: Hex) {
    const action = await chainRead('Read action state from BNB testnet', () =>
      rpc.readContract({ address: config.contracts.actionGate, abi: actionGateAbi, functionName: 'getAction', args: [gateId, actionId], blockTag: 'finalized' })
    );
    return { deadline: Number(action.deadline), capacity: action.capacity, redeemed: action.redeemed };
  }

  /**
   * Builds a redemption proof bound to a new ticket. Store the result before submitting it. An action
   * with `choices` in the policy needs a `choice`, counted from 0: the ticket then seals it.
   */
  async function prepareClaim(input: { gateId: Hex; actionId: Hex; secret: Uint8Array; choice?: number; onProving?: () => void }): Promise<Claim> {
    const gate = await readGate(input.gateId);
    const options = gate.policy.actions.find((a) => a.id === input.actionId)?.choices;
    const { choice } = input;
    if (options ? choice === undefined || !Number.isInteger(choice) || choice < 0 || choice >= options.length : choice !== undefined) throw new SaesameError('INVALID_REQUEST', 'Choose one of the options.');
    if (gate.paused) throw new SaesameError('GATE_PAUSED');
    const action = await readAction(input.gateId, input.actionId);
    if (action.deadline === 0) throw new SaesameError('NOT_FOUND', 'No such action.');
    if (action.deadline <= Math.floor(Date.now() / 1000)) throw new SaesameError('ACTION_CLOSED');
    if (action.redeemed >= action.capacity) throw new SaesameError('CAPACITY_REACHED');
    const { group } = await readGroup(gate);
    const vote: VoteOpening | undefined = choice === undefined ? undefined : { choice, salt: randomHex(32) };
    const ticketSecret = vote ? voteTicket({ gateId: input.gateId, actionId: input.actionId, ...vote }).ticketSecret : randomHex(32);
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
      statusToken: randomHex(32).slice(2),
      ...(vote ? { vote } : {})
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
          statusHash,
          ...(claim.vote ? { vote: claim.vote } : {})
        }
      })
    );
    return { ...claim, ...result };
  }

  /** Reads the service’s view of a submitted redemption (F6). */
  const getRedemptionStatus = (claim: Pick<Claim, 'operationId' | 'statusToken'>) =>
    step(onStep, 'F6', 'Check redemption status', () => api.call<RedemptionView>(`/v1/redemptions/${claim.operationId}`, { token: claim.statusToken }));

  /** Confirms the ticket independently of the service, from finalized chain state. */
  const isTicketOnChain = async (claim: Pick<Claim, 'gateId' | 'actionId' | 'nullifier' | 'ticketCommitment'>): Promise<boolean> =>
    (await ticketOf(claim)) === claim.ticketCommitment;

  function ticketOf(claim: Pick<Claim, 'gateId' | 'actionId' | 'nullifier'>): Promise<Hex> {
    return chainRead('Confirm the ticket on BNB testnet', () =>
      rpc.readContract({
        address: config.contracts.actionGate,
        abi: actionGateAbi,
        functionName: 'ticketOf',
        args: [claim.gateId, claim.actionId, BigInt(claim.nullifier)],
        blockTag: 'finalized'
      })
    );
  }

  /**
   * A question: its options, when it closes and how many votes are on chain. `votes` is null until it
   * closes; then it holds every opening the service has. Options and deadline come from the chain. The
   * list is the service's word until `recountVotes` has compared it with the contract.
   */
  async function readVotes(gateId: Hex, actionId: Hex): Promise<VoteList> {
    const choices = (await readGate(gateId)).policy.actions.find((a) => a.id === actionId)?.choices;
    if (!choices) throw new SaesameError('NOT_FOUND', 'No such question.');
    const [{ votes }, action] = await Promise.all([
      step(onStep, 'F6', 'Read the votes', () => api.call<VotesView>(`/v1/gates/${gateId}/votes/${actionId}`)),
      readAction(gateId, actionId)
    ]);
    return { gateId, actionId, choices, closesAt: action.deadline, cast: action.redeemed, votes };
  }

  /**
   * Reads the ticket of every published vote from the finalized contract and counts again. `wrong`
   * lists votes the contract does not have, `missing` counts votes on chain that nobody opened.
   */
  async function recountVotes(list: VoteList, onProgress?: (checked: number) => void): Promise<Recount> {
    const votes = list.votes ?? [];
    const tickets = new Map<string, Hex>();
    const waiting = [...new Set(votes.map((v) => v.nullifier))];
    const worker = async () => {
      for (let nullifier = waiting.pop(); nullifier !== undefined; nullifier = waiting.pop()) {
        tickets.set(nullifier, await ticketOf({ gateId: list.gateId, actionId: list.actionId, nullifier }));
        onProgress?.(tickets.size);
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    return recount({ ...list, votes, ticketOf: (nullifier) => tickets.get(nullifier) });
  }

  /**
   * Follows a submitted claim until it is final or refused. Final means that this browser has read
   * the ticket back from the finalized contract itself. `onChange` is called with the first answer
   * and with every new stage. A few unanswered questions in a row are not a failure. Nothing about
   * the wait is kept, so an application that stored the claim can call this again after a reload.
   */
  async function followClaim(
    claim: Claim,
    options: { onChange?: (progress: ClaimProgress) => void; signal?: AbortSignal; intervalMs?: number } = {}
  ): Promise<ClaimProgress> {
    let failures = 0;
    let last: string | undefined;
    for (;;) {
      if (options.signal?.aborted) throw options.signal.reason;
      try {
        const view = await getRedemptionStatus(claim);
        let stage = claimStage(view);
        const onChain = stage === 'final' && (await isTicketOnChain(claim));
        // The service says final but this browser cannot see it yet: not final for the holder.
        if (stage === 'final' && !onChain) stage = 'on-chain';
        const progress = { ...view, stage, onChain };
        failures = 0;
        if (options.signal?.aborted) throw options.signal.reason;
        const key = `${stage} ${view.txHash ?? ''}`;
        if (key !== last) options.onChange?.(progress);
        last = key;
        if (stage === 'final' || stage === 'refused') return progress;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (options.signal?.aborted || code === 'NOT_FOUND' || code === 'TUNNEL_UNAVAILABLE' || ++failures > 5) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, options.intervalMs ?? 2000));
    }
  }

  /**
   * Enrolment tells the issuer that this invitation now has this commitment. It also renews a
   * membership that ends. `memberUntil` is when it ends, in Unix seconds, or null.
   */
  const enroll = (input: { invite: string; secret: Uint8Array }) =>
    step(onStep, 'F2', 'Enrol with an invitation', () =>
      api.call<{ gateId: Hex; status: 'awaiting-issuer-publication'; memberUntil?: number | null }>('/v1/enrollments', { body: { invite: input.invite, commitment: commitmentOf(input.secret).toString() } })
    );

  /**
   * Puts a card forward with a BNB wallet, for a gate whose `wallet` is not null. `sign` shows the
   * message to the wallet (`personal_sign`) and returns the signature. The service sees the wallet
   * once, here; later visits and claims use only the card. Safe to repeat with the same card.
   */
  async function joinWithWallet(input: { gateId: Hex; secret: Uint8Array; address: Hex; sign: (message: string) => Promise<Hex> }) {
    const commitment = commitmentOf(input.secret).toString();
    const card = { gateId: input.gateId, commitment, audience: config.audience };
    const { nonce, expiresAt } = await step(onStep, 'F2', 'Ask for a message to sign', () => api.call<WalletChallengeView>('/v1/wallet/challenges', { body: card }));
    if (!/^[0-9a-f]{64}$/.test(nonce) || Math.abs(expiresAt - WALLET_MESSAGE_SECONDS - Date.now() / 1000) > 86_400) throw new SaesameError('INVALID_CHALLENGE');
    const signature = await input.sign(walletMessage({ ...card, address: input.address, nonce, expiresAt }));
    return step(onStep, 'F2', 'Join with a wallet', () =>
      api.call<{ gateId: Hex; status: 'awaiting-issuer-publication'; memberUntil: number | null }>('/v1/wallet/enrollments', { body: { ...card, address: input.address, nonce, signature } })
    );
  }

  /**
   * Whether a credential is in the current group, and how many there are. The whole group is
   * downloaded and searched in this browser, so nobody is told which credential was looked for.
   */
  async function checkMembership(input: { gateId: Hex; commitment: string }): Promise<MembershipCheck> {
    const gate = await readGate(input.gateId);
    const { snapshot } = await readGroup(gate);
    const nobody = placeholderCommitment(input.gateId).toString();
    const members = snapshot.members.filter((m) => m !== '0' && m !== nobody);
    return { gate, member: members.includes(input.commitment), size: members.length };
  }

  /** Public service status, fetched through the same tunnel. Informational only, never an authority. */
  const getServiceHealth = () => step(onStep, 'F2', 'Read service health', () => api.call<ServiceHealth>('/v1/health'));

  /** The gate policy, checked against the hash anchored on chain. */
  const getPolicy = async (gateId: Hex) => (await readGate(gateId)).policy;

  /**
   * Prepares and submits one redemption. `onPrepared` must persist the claim: it holds the ticket
   * secret, and submitting the same claim again is the only safe retry.
   */
  async function claimTicket(input: {
    gateId: Hex;
    actionId: Hex;
    secret: Uint8Array;
    onPrepared: (claim: Claim) => void | Promise<void>;
    onProving?: () => void;
  }) {
    const claim = await prepareClaim(input);
    await input.onPrepared(claim);
    return submitClaim(claim);
  }

  /**
   * Loads the Nym client code and the circuit files, and checks the latter, before they are needed.
   * Call it when the page loads. Both come from your own host, not through the tunnel: fetched at
   * the moment of proving, the request would tell that host when, and from which address, a proof
   * was about to be made. Nothing reaches the Nym network until `connect`.
   */
  const prepare = async (): Promise<void> => {
    await Promise.all([loadCircuit(), transport.preload?.()]);
  };

  return {
    getPolicy,
    claimTicket,
    prepare,
    getServiceHealth,
    /**
     * Builds the Nym tunnel. Every other call fails until this resolves. It also starts `prepare`
     * if the application has not, so the circuit files are never first asked for while proving.
     */
    connect: () => {
      // A failure here is reported by the proof that needs the files, which tries again.
      loadCircuit().catch(() => {});
      return transport.connect();
    },
    /** Closes the tunnel for good. */
    disconnect: () => transport.disconnect(),
    /** Tunnel state: idle, connecting, ready, failed or closed. */
    get status() {
      return transport.status;
    },
    readGate,
    readGroup,
    readAction,
    proveAccess,
    openDoor,
    presentMembership,
    presentToContract,
    /** A viem public client whose every request goes through the tunnel. */
    chain: rpc as PublicClient,
    fetchResource,
    prepareClaim,
    submitClaim,
    getRedemptionStatus,
    followClaim,
    isTicketOnChain,
    readVotes,
    recountVotes,
    enroll,
    joinWithWallet,
    checkMembership
  };
}

/** The holder client returned by createSaesameClient. */
export type SaesameClient = ReturnType<typeof createSaesameClient>;
