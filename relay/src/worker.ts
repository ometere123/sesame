/**
 * The thread that owns the Nym tunnel. A tunnel cannot be rebuilt inside one JavaScript realm, so
 * the main thread ends this one on any failure and starts another. The only way out of here is
 * the strict transport: one allowed origin, no redirects, no fallback.
 */
import { parentPort } from 'node:worker_threads';
import { createPrivacyTransport } from '../../packages/nym-transport/src/index.ts';
import { RPC_URL } from './config.ts';

const port = parentPort!;
const transport = createPrivacyTransport({ allowedOrigins: [RPC_URL], connectTimeoutMs: 30_000, requestTimeoutMs: 30_000 });
let connecting: Promise<void> | undefined;

port.on('message', async ({ n, body }: { n: number; body: string }) => {
  try {
    await (connecting ??= transport.connect());
    const response = await transport.privacyFetch(RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const text = await response.text();
    if (!response.ok) throw new Error(`RPC answered ${response.status}`);
    port.postMessage({ n, text });
  } catch (error) {
    // The message only: nothing about the request.
    port.postMessage({ n, error: String((error as { code?: string }).code ?? 'FAILED') });
  }
});
