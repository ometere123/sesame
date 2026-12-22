/**
 * A viem transport that sends JSON-RPC through the strict Nym transport. Use it with any viem
 * public or wallet client to run a transaction's whole life through the mixnet: reads, gas
 * estimation, simulation, broadcast, receipt polling and finality. There is no fallback.
 */
import { TransportError, type PrivacyTransport } from '@saesame/nym-transport';
import { custom, type Transport } from 'viem';

/**
 * `rpcUrl` must be on the transport's allowlist and the transport connected. Writes are not
 * retried, so a transaction is never broadcast twice by this layer.
 */
export function nymRpcTransport(transport: PrivacyTransport, rpcUrl: string): Transport {
  let id = 0;
  return custom(
    {
      async request({ method, params }: { method: string; params?: unknown }) {
        const response = await transport.privacyFetch(rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: params ?? [] })
        });
        const reply = (await response.json()) as { result?: unknown; error?: { code: number; message: string; data?: unknown } };
        if (reply.error) throw Object.assign(new Error(reply.error.message), reply.error);
        return reply.result;
      }
    },
    { retryCount: 0 }
  );
}

export { TransportError };
