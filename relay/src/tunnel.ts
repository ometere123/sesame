/** Sends through the tunnel thread, replacing the thread and trying once more if it fails. */
export interface TunnelThread {
  postMessage(message: { n: number; body: string; sponsor?: boolean }): void;
  on(event: 'message', listener: (reply: { n: number; text?: string; error?: string }) => void): unknown;
  on(event: 'error' | 'exit', listener: () => void): unknown;
  terminate(): unknown;
}

export interface TunnelOptions {
  attemptMs?: number;
  /** The sponsor is a saving, not a need, so nobody waits long for it. It is asked once. */
  sponsorMs?: number;
  /**
   * A tunnel left alone this long is replaced before use. The platform suspends an idle function,
   * and the connection does not survive it: waiting for it to time out costs far more than a new one.
   */
  idleMs?: number;
  log?: (event: Record<string, unknown>) => void;
}

export function createTunnel(spawn: () => TunnelThread, { attemptMs = 50_000, sponsorMs = 15_000, idleMs = 20_000, log = () => {} }: TunnelOptions = {}) {
  interface Live {
    thread: TunnelThread;
    usedAt: number;
    waiting: Map<number, (reply: { text?: string; error?: string }) => void>;
  }
  let live: Live | undefined;
  let counter = 0;

  function retire(dead: Live): void {
    if (live === dead) live = undefined;
    for (const answer of dead.waiting.values()) answer({ error: 'CLOSED' });
    dead.waiting.clear();
    void dead.thread.terminate();
  }

  function start(): Live {
    const next: Live = { thread: spawn(), usedAt: Date.now(), waiting: new Map() };
    next.thread.on('message', (reply) => next.waiting.get(reply.n)?.(reply));
    next.thread.on('error', () => retire(next));
    next.thread.on('exit', () => retire(next));
    return next;
  }

  function attempt(body: string, sponsor: boolean): Promise<string> {
    if (live && live.waiting.size === 0 && Date.now() - live.usedAt > idleMs) {
      log({ event: 'tunnel_replaced', reason: 'idle', idleMs: Date.now() - live.usedAt });
      retire(live);
    }
    const current = (live ??= start());
    const n = ++counter;
    return new Promise<string>((resolve, reject) => {
      const done = (reply: { text?: string; error?: string }) => {
        clearTimeout(timer);
        current.waiting.delete(n);
        current.usedAt = Date.now();
        if (reply.text !== undefined) resolve(reply.text);
        // A sponsor that does not answer says nothing about the tunnel, which others may be using.
        else if (sponsor) reject(new Error(reply.error ?? 'FAILED'));
        else {
          if (live === current) log({ event: 'tunnel_replaced', reason: reply.error ?? 'FAILED' });
          retire(current);
          reject(new Error(reply.error ?? 'FAILED'));
        }
      };
      const timer = setTimeout(() => done({ error: 'TIMEOUT' }), sponsor ? sponsorMs : attemptMs);
      current.waiting.set(n, done);
      current.thread.postMessage(sponsor ? { n, body, sponsor } : { n, body });
    });
  }

  /**
   * Sending the same request twice is safe here: reads change nothing, and a signed transaction
   * is one transaction however often it is sent.
   */
  return (body: string, sponsor = false): Promise<string> => (sponsor ? attempt(body, true) : attempt(body, false).catch(() => attempt(body, false)));
}
