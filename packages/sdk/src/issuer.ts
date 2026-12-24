/** Issuer administration. Uses the same transport, so it needs no cross-origin access to the API. */
import type { PrivacyTransport } from '@saesame/nym-transport';
import type { createGateRequest, ErrorCode, Limits, Policy, RedemptionStatus, WalletRule, Website } from '@saesame/types';
import type { z } from 'zod';
import type { Hex } from 'viem';
import { apiCaller } from './http.ts';

/** A gate as the issuer sees it. */
export interface IssuerGate {
  /** Gate identifier. */
  gate_id: Hex;
  /** Name the identifier was derived from. */
  name: string;
  /** The title members see. Missing from older services. */
  title?: string;
  /** Unix time in seconds. */
  created_at: number;
  /** People who joined and wait for the next publication. Missing from older services. */
  waiting?: number;
  /** Members in the current group. Not told to helpers. */
  active_members?: number;
  /** Members replaced by zero leaves. Not told to helpers. */
  revoked_members?: number;
  /** Latest epoch final on chain, or null. Not told to helpers. */
  anchored_epoch?: number | null;
  /** The organiser it belongs to, or null for the owner. Told to the owner only. */
  organiser_id?: string | null;
}
/** One entry of a gate’s root history. */
export interface IssuerEpoch {
  /** Epoch number. */
  epoch: number;
  /** Membership root. */
  root: string;
  /** Hash of the snapshot document. */
  snapshot_hash: Hex;
  /** Leaves, including revoked ones. */
  member_count: number;
  /** When the root became final, or null. */
  anchored_at: number | null;
  /** Anchoring transaction. */
  tx_hash: Hex | null;
}
/** One entry of the transaction outbox. */
export interface IssuerOperation {
  /** Operation identifier. */
  id: string;
  /** Which contract call it makes. */
  kind: 'create_gate' | 'register_action' | 'advance_root' | 'set_paused' | 'redeem';
  /** Gate it acts on. */
  gate_id: Hex;
  /** queued, submitted, reconciling, confirmed or rejected. */
  status: RedemptionStatus;
  /** Why it was rejected. */
  reason: ErrorCode | 'REVERTED' | null;
  /** Transaction, once signed. */
  tx_hash: Hex | null;
  /** Gas paid by the relayer. */
  spent_wei: string | null;
  /** Signed transactions so far. */
  attempts: number;
  /** Unix time in seconds. */
  created_at: number;
  /** Unix time of the last change. */
  updated_at: number;
}
/** One gate with its chain state, content, history and transactions. */
export interface IssuerGateDetail {
  /** Gate identifier. */
  gateId: Hex;
  /** Name the identifier was derived from. */
  name: string;
  /** Unix time in seconds. */
  createdAt: number;
  /** Address whose signature the registry accepts. */
  issuer: Hex;
  /** The published policy. */
  policy: Policy;
  /** Hash of the policy anchored on chain. */
  policyHash: Hex;
  /** Finalized chain state, or null before the gate is created. */
  chain: { epoch: number; root: string; paused: boolean } | null;
  /** Counts only. */
  members: { active: number; waiting?: number; revoked: number; limit: number; pendingInvites: number };
  /** Stored membership differs from the chain and no update is on its way: publish again. */
  unpublished: boolean;
  /** A membership update is waiting for the chain. */
  pending: boolean;
  /** One-use actions, with redemptions counted by the contract. */
  actions: Array<{ id: Hex; title: string; choices?: string[]; deadline: number | null; capacity: number | null; redeemed: number }>;
  /** Protected documents and the hash of their current text. */
  resources: Array<{ id: string; title: string; audiences: string[]; sha256: string | null }>;
  /** Newest first. */
  epochs: IssuerEpoch[];
  /** Newest first. */
  operations: IssuerOperation[];
  /** Gas the relayer has paid for this gate. */
  gasSpentWei: string;
}
/** Whose access key this is. */
export interface IssuerAccount {
  /** 'owner', or the identifier the activity log uses. */
  id: string;
  /** The owner runs the service, an organiser runs their own groups, a helper invites to the ones they were given. */
  role: 'owner' | 'organiser' | 'helper';
  /** The name the key was given. */
  label: string;
  /** Organisers only. */
  limits?: Limits;
  /** What of the limits is in use. */
  used?: Limits;
}
/** An organiser, as the owner sees them. */
export interface Organiser {
  /** Identifier. */
  id: string;
  /** The name the key was given. */
  label: string;
  /** Unix time in seconds. */
  createdAt: number;
  /** The key and those of their helpers are refused. */
  suspended: boolean;
  /** What they may use. */
  limits: Limits;
  /** What they do use. */
  used: Limits;
}
/** A helper of the caller. */
export interface Helper {
  /** Identifier. */
  id: string;
  /** The name the key was given. */
  label: string;
  /** Unix time in seconds. */
  createdAt: number;
  /** The key is refused. */
  suspended: boolean;
  /** Groups they may invite to. */
  gateIds: Hex[];
}
/** What the invitation leads to. */
export interface InviteOptions {
  /** Days the invitation can be used, up to 30. One if absent. */
  validDays?: number;
  /** Days the membership lasts. Without an end if absent. */
  memberDays?: number;
}
/** One invitation, shown once. */
export interface Invitation {
  /** The secret to hand to one person. */
  code: string;
  /** Public identifier, repeated on the member it leads to. */
  inviteId: string;
  /** When the invitation stops working, in Unix seconds. */
  expiresAt: number;
}
/** Members of a group as its organiser sees them. */
export interface MemberList {
  /** A membership change is waiting for the chain. */
  pending: boolean;
  /** In order of joining. `byWallet` means a wallet instead of an invitation; which one is not kept. `memberUntil` is in Unix seconds, or null for no end. */
  members: Array<{ commitment: string; inviteId: string | null; byWallet: boolean; memberUntil: number | null; state: 'waiting' | 'member' | 'expired' | 'removed' }>;
  /** Invitations not used yet. */
  invitations: Array<{ inviteId: string; expiresAt: number; memberDays: number | null }>;
}
/** One line of the activity log. */
export interface Activity {
  /** Unix time in seconds. */
  at: number;
  /** 'owner', 'service', or the identifier of an organiser or helper. Null in older entries. */
  actor: string | null;
  /** The name of that key. */
  label: string | null;
  /** What was done. */
  action: string;
  /** The group it was done to, or empty. */
  gate_id: string;
  /** A count, an epoch or an identifier. */
  detail: string;
}
/** What pays for the chain, for the operator to look after. */
export interface RelayerFunds {
  /** One entry per relayer key. `low` means it should be topped up. */
  relayers: Array<{ address: Hex; balanceWei: string; low: boolean; inFlight: number }>;
  /** The gas budget all keys share. */
  budget: { totalWei: string; spentWei: string; reservedWei: string; remainingWei: string; low: boolean };
  /** Roughly how many more claims the balances and the budget pay for. */
  claimsLeft: number;
  /** How the relayer reaches the chain. */
  route: 'mixnet' | 'direct';
  /** The Nym relays. `unlisted` names relayer keys a relay would refuse. */
  relays: Array<{ host: string; ok: boolean; unlisted: Hex[] }>;
}
/** The Telegram bot of the service. */
export interface TelegramStatus {
  /** False: the service has no bot token, and there is no Telegram door. */
  configured: boolean;
  /** Its username. */
  bot?: string;
  /** Telegram sends its updates to this service. */
  listening?: boolean;
  /** Updates Telegram could not deliver yet. */
  pending?: number;
  /** When a delivery last failed, in Unix seconds. */
  lastErrorAt?: number | null;
}
/** The Telegram group of a gate, as its organiser sees it. */
export interface DoorStatus {
  /** The service has a bot. */
  available: boolean;
  /** A chat is connected. */
  connected: boolean;
  /** Title of the chat. */
  title?: string;
  /** Anybody can join without a pass. */
  public?: boolean;
  /** What the bot still needs, in words. Empty when it can invite and remove people. */
  missing?: string[];
  /** Accounts the bot has let in and still looks after. */
  joined?: number;
  /** Telegram did not answer, so the rest is unknown. */
  unreachable?: boolean;
}
/** Connects one chat, once. */
export interface DoorCode {
  /** Username of the bot. */
  bot: string;
  /** What an administrator of the chat posts there. */
  command: string;
  /** Adds the bot to a chat with the rights it needs and posts the code. */
  addUrl: string;
  /** Unix time in seconds. */
  expiresAt: number;
}
/** Request body for creating a gate. See the CreateGateRequest schema. */
export type NewGate = z.infer<typeof createGateRequest>;

/**
 * Creates an issuer client. `adminToken` is the owner's token or the access key of an organiser or
 * helper; the service decides what it may do. It uses the same transport, so the service needs no
 * cross-origin access.
 */
export function createIssuerClient(config: { transport: PrivacyTransport; apiUrl: string; adminToken: string }) {
  const api = apiCaller(config.transport, config.apiUrl);
  const call = <T>(path: string, body?: unknown) => api.call<T>(`/v1/issuer${path}`, { body, token: config.adminToken });
  type Published = { epoch: number; root: string; operationId: string | null };
  type NewKey = { id: string; key: string };
  const invite = (gateId: Hex, count: number, options: InviteOptions = {}) => call<{ invites: string[]; inviteIds: string[]; expiresAt: number }>('/invites', { gateId, count, ...options });
  return {
    /** The rule for joining with a BNB wallet, and how many wallets have. */
    getWalletRule: (gateId: Hex) => call<{ available: boolean; rule: WalletRule | null; joined: number }>(`/gates/${gateId}/wallet-rule`),
    /** Sets that rule, or removes it with null. `amount` is as people read it, such as "0.5". */
    setWalletRule: (gateId: Hex, rule: Omit<WalletRule, 'minimum'> | null) => call<{ rule: WalletRule | null }>(`/gates/${gateId}/wallet-rule`, { rule }),
    /** Web sites groups may be used on: those of the service, and those asked for. */
    listWebsites: () => call<{ always: string[]; websites: Website[] }>('/websites'),
    /** Asks the owner to allow your site, given as its origin. The owner's own request is approved at once. */
    requestWebsite: (origin: string) => call<{ id: string; state: Website['state'] }>('/websites', { origin }),
    /** Owner only: approves or refuses. Refusing one that was approved stops it at once. */
    decideWebsite: (id: string, state: 'approved' | 'refused') => call<{ id: string; state: Website['state'] }>(`/websites/${id}`, { state }),
    /** The Telegram bot. Owner only. */
    getTelegram: () => call<TelegramStatus>('/telegram'),
    /** Tells Telegram to send updates to this service. Owner only, safe to repeat. */
    registerTelegram: () => call<{ bot: string }>('/telegram/webhook', {}),
    /** The Telegram group of a gate. */
    getDoor: (gateId: Hex) => call<DoorStatus>(`/gates/${gateId}/door`),
    /** Makes a one-time code that connects a Telegram group. */
    connectDoor: (gateId: Hex) => call<DoorCode>(`/gates/${gateId}/door`, {}),
    /** Forgets the Telegram group and its accounts. Nobody is removed from it. */
    removeDoor: (gateId: Hex) => call<{ gateId: Hex }>(`/gates/${gateId}/door/remove`, {}),
    /** Whose key this is, and what it may use. */
    getAccount: () => call<IssuerAccount>('/me'),
    /** Gates with member counts. */
    listGates: async () => (await call<{ gates: IssuerGate[] }>('/gates')).gates,
    /** Creates a gate and queues its registration on chain. */
    createGate: (gate: NewGate) => call<{ gateId: Hex; policyHash: Hex; root: string; operations: string[] }>('/gates', gate),
    /** One gate in full. */
    getGate: (gateId: Hex) => call<IssuerGateDetail>(`/gates/${gateId}`),
    /** Replaces the text of a protected document. */
    updateResource: (gateId: Hex, resourceId: string, body: string) => call<{ sha256: string }>(`/gates/${gateId}/resources/${resourceId}`, { body }),
    /** Root history of a gate. */
    listEpochs: async (gateId: Hex) => (await call<{ epochs: IssuerEpoch[] }>(`/roots/${gateId}`)).epochs,
    /** The 50 most recent chain operations. */
    listOperations: async () => (await call<{ operations: IssuerOperation[] }>('/operations')).operations,
    /** Relayer balances, the shared gas budget and the state of the relays. */
    getRelayers: () => call<RelayerFunds>('/relayers'),
    /** Single-use invitations, valid for 24 hours. */
    createInvites: async (gateId: Hex, count: number) => (await invite(gateId, count)).invites,
    /** Single-use invitations with their public identifiers, for keeping names on your side. */
    createInvitations: async (gateId: Hex, count: number, options?: InviteOptions): Promise<Invitation[]> => {
      const made = await invite(gateId, count, options);
      return made.invites.map((code, i) => ({ code, inviteId: made.inviteIds[i]!, expiresAt: made.expiresAt }));
    },
    /** Everybody in the group or waiting for it, and invitations not used yet. */
    listMembers: (gateId: Hex) => call<MemberList>(`/gates/${gateId}/members`),
    /** Lets in everybody who waits, in one epoch. */
    publish: (gateId: Hex) => call<Published>('/publish', { gateId }),
    /** Removes members by commitment and publishes the next epoch. For people who only wait, nothing is sent to the chain and `operationId` is null. */
    revoke: (gateId: Hex, commitments: string[]) => call<Published>('/revocations', { gateId, commitments }),
    /** Sets how many days from today memberships last, or null for no end. Removed members wait to be let back in. */
    renew: (gateId: Hex, commitments: string[], memberDays: number | null) => call<{ renewed: number }>(`/gates/${gateId}/renewals`, { commitments, memberDays }),
    /** Owner only: single-use passes into the demo capacity kept for reviewers. Shown once. */
    createDemoPasses: (count: number, ttlHours: number) => call<{ passes: string[]; expiresAt: number }>('/demo-passes', { count, ttlHours }),
    /** Pauses or resumes a gate on chain. */
    setPaused: (gateId: Hex, paused: boolean) => call<{ operationId: string }>('/pause', { gateId, paused }),
    /** Who did what, newest first. */
    listActivity: async () => (await call<{ activity: Activity[] }>('/activity')).activity,
    /** Owner only: organisers with their limits and what they use. */
    listOrganisers: async () => (await call<{ organisers: Organiser[] }>('/organisers')).organisers,
    /** Owner only: adds an organiser. The key is shown once. */
    createOrganiser: (label: string, limits: Limits) => call<NewKey>('/organisers', { label, limits }),
    /** Owner only: renames, limits, suspends or resumes an organiser. */
    changeOrganiser: (id: string, change: { label?: string; limits?: Limits; suspended?: boolean }) => call<{ id: string }>(`/organisers/${id}`, change),
    /** Owner only: replaces an organiser’s key. The old one stops at once. */
    replaceOrganiserKey: (id: string) => call<NewKey>(`/organisers/${id}/key`, {}),
    /** Owner only: gives a gate to an organiser, or back to the owner with null. */
    transferGate: (gateId: Hex, organiserId: string | null) => call<{ gateId: Hex; organiserId: string | null }>(`/gates/${gateId}/owner`, { organiserId }),
    /** Your helpers. */
    listHelpers: async () => (await call<{ helpers: Helper[] }>('/helpers')).helpers,
    /** Adds a helper who may invite to these gates. The key is shown once. */
    createHelper: (label: string, gateIds: Hex[]) => call<NewKey>('/helpers', { label, gateIds }),
    /** Renames, reassigns, suspends or resumes a helper. */
    changeHelper: (id: string, change: { label?: string; gateIds?: Hex[]; suspended?: boolean }) => call<{ id: string }>(`/helpers/${id}`, change),
    /** Replaces a helper’s key. The old one stops at once. */
    replaceHelperKey: (id: string) => call<NewKey>(`/helpers/${id}/key`, {})
  };
}

/** The client returned by createIssuerClient. */
export type IssuerClient = ReturnType<typeof createIssuerClient>;
