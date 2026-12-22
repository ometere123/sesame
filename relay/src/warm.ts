/**
 * A transaction and the next one are tens of seconds apart, and a new tunnel costs its first call
 * about twenty. So after real work the tunnel is used now and then for a while, which keeps it open.
 * The window is short and starts only from an authorised call: nobody else can hold the relay awake.
 */
export interface KeepWarmOptions {
  /** Shorter than the age at which the tunnel is replaced as idle. */
  everyMs?: number;
  forMs?: number;
  log?: (event: Record<string, unknown>) => void;
}

/** Returns the function to call after real work. Its promise settles when the window closes. */
export function createKeepWarm(ping: () => Promise<unknown>, { everyMs = 15_000, forMs = 75_000, log = () => {} }: KeepWarmOptions = {}) {
  let usedAt = 0;
  let holding: Promise<void> | undefined;
  return (): Promise<void> => {
    usedAt = Date.now();
    return (holding ??= (async () => {
      let pings = 0;
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, everyMs));
        if (Date.now() - usedAt >= forMs) break;
        // A failed ping is not an error here: the next real call replaces the tunnel as usual.
        await ping().then(() => (pings += 1), () => {});
      }
      holding = undefined;
      log({ event: 'tunnel_held', pings });
    })());
  };
}
