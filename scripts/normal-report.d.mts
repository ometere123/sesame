export interface CleanReport {
  site: string;
  recordedOn: string;
  gateId: string;
  steps: Array<{ step: string; ok: boolean | null; ms: number | null; code: string | null }>;
  transactions: Array<{ kind: string; txHash: string }>;
  requests: Array<{ flow: string; ok: boolean; ms: number | null }>;
}
export function cleanReport(report: unknown, contracts: Record<string, { address: string }>, now?: number): CleanReport;
export function belongs(receipt: { status: string; logs: Array<{ address: string; topics: string[] }> } | null, gateId: string, contracts: Record<string, { address: string }>): boolean;
