/** Waiting times quoted in the interface, from the recorded runs (`pnpm evidence:collect`). */
import recorded from './measured.json';

export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} seconds`;
  return seconds % 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds / 60} min`;
}

const { cold, demo } = recorded;

/** The same ceiling the transport uses before it gives up on a gateway. */
export const TUNNEL_LIMIT_MINUTES = 3;

export const TUNNEL_TIMING = `Of ${cold.attempts} recorded tries, half were ready within ${Math.round(cold.medianMs / 1000)} seconds and ${cold.failed} did not connect; then the page tries again. A slow one can take up to ${TUNNEL_LIMIT_MINUTES} minutes.`;
export const DEMO_TIMING = `All eleven steps took ${duration(demo.minMs)} and ${duration(demo.maxMs)} in the recorded runs.`;
