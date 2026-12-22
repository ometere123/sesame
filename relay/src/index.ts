import { Worker } from 'node:worker_threads';
import { createHandler } from './handler.ts';
import { createTunnel } from './tunnel.ts';

const log = (event: Record<string, unknown>) => console.log(JSON.stringify(event));

export default createHandler({ log, send: createTunnel(() => new Worker(new URL('./worker.mjs', import.meta.url)), { log }) });
