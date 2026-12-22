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

/**
 * Returns the function to call after real work, inside the request that did it. Its promise is what
 * that request waits on, so it ends a fixed time later: a newer call takes the hold over, and no
 * request is kept open past the platform's limit for it.
 */
export function createKeepWarm(ping: () => Promise<unknown>, { everyMs = 15_000, forMs = 60_000, log = () => {} }: KeepWarmOptions = {}) {
  let latest = 0;
  return async (): Promise<void> => {
    const mine = ++latest;
    const until = Date.now() + forMs;
    let pings = 0;
    while (Date.now() + everyMs <= until) {
      await new Promise((resolve) => setTimeout(resolve, everyMs));
      if (mine !== latest) return;
      // A failed ping is not an error here: the next real call replaces the tunnel as usual.
      await ping().then(() => (pings += 1), () => {});
    }
    if (mine === latest) log({ event: 'tunnel_held', pings });
  };
}
