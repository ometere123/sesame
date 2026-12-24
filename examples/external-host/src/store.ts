/**
 * The whole application's state, in memory, shared by every page. Moving between pages changes
 * nothing here: the Nym tunnel, the membership, the grant and a running task carry on.
 */
import type { Access, Claim, RedemptionStatus, ResourceView, TunnelStatus } from '@saesame/sdk';
import type { PracticeSession } from './practice.js';

export type Tone = 'ok' | 'bad' | 'wait' | '';
export interface Task {
  busy: boolean;
  message: string;
  tone: Tone;
}

/** creating: the practice gate is not yet final on chain. */
export type MemberStage = 'creating' | 'ready' | 'withdrawing' | 'withdrawn';

export interface Member {
  secret: Uint8Array;
  gateId: `0x${string}`;
  /** Present for a practice membership. Its token can withdraw this member and nothing else. */
  practice?: PracticeSession & { token: string };
  stage: MemberStage;
}

export interface Reservation {
  /** Holds the ticket secret: kept before it is first sent, so a retry submits the same one. */
  claim: Claim;
  status?: RedemptionStatus;
  /** 'sent', 'on-chain' and so on. Missing while the service is older than this field. */
  stage?: string;
  txHash?: string;
  reason?: string;
  /** This browser read the ticket back from the finalized chain. */
  onChain?: boolean;
}

export interface Slip {
  admitted: boolean;
  status: number;
  code?: string;
  epoch?: number;
  validUntil?: number;
  checked?: string[];
  learned?: string;
}

export interface Withdrawal {
  desk: string | null;
  read: string | null;
  proof: string;
}

export interface Receipt {
  what: string;
  txHash: string;
}

interface State {
  tunnel: TunnelStatus;
  member: Member | null;
  access: Access | null;
  /** The last grant ran out or was ended; say so rather than showing a blank shelf. */
  lapsed: boolean;
  bodies: Map<string, ResourceView>;
  reservation: Reservation | null;
  slip: Slip | null;
  withdrawal: Withdrawal | null;
  /** A reviewer's single-use pass, not yet spent. */
  pass: string | null;
  receipts: Receipt[];
  log: string[];
}

type Watcher = { host: Node; update: () => void };

class Store implements State {
  tunnel: TunnelStatus = 'idle';
  member: Member | null = null;
  access: Access | null = null;
  lapsed = false;
  bodies = new Map<string, ResourceView>();
  reservation: Reservation | null = null;
  slip: Slip | null = null;
  withdrawal: Withdrawal | null = null;
  pass: string | null = null;
  receipts: Receipt[] = [];
  log: string[] = [];
  tasks: Record<string, Task> = {};

  private watchers = new Set<Watcher>();
  private queued = false;

  /** Calls `update` after changes, for as long as `host` is on the page. */
  watch(host: Node, update: () => void): void {
    this.watchers.add({ host, update });
  }

  changed(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      // Pages are built and inserted in one go, so by now anything still detached has been discarded.
      for (const watcher of this.watchers) {
        if (watcher.host.isConnected) watcher.update();
        else this.watchers.delete(watcher);
      }
    });
  }

  say(task: string, message: string, tone: Tone = 'wait'): void {
    this.tasks[task] = { busy: this.tasks[task]?.busy ?? false, message, tone };
    this.changed();
  }

  busy(task: string): boolean {
    return this.tasks[task]?.busy ?? false;
  }
}

export const store = new Store();
