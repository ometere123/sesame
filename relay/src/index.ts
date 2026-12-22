import { Worker } from 'node:worker_threads';
import { waitUntil } from '@vercel/functions';
import { createHandler } from './handler.ts';
import { createTunnel } from './tunnel.ts';
import { createKeepWarm } from './warm.ts';

const log = (event: Record<string, unknown>) => console.log(JSON.stringify(event));

const send = createTunnel(() => new Worker(new URL('./worker.mjs', import.meta.url)), { log });
const hold = createKeepWarm(() => send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] })), { log });

export default createHandler({ log, send, used: () => waitUntil(hold()) });
