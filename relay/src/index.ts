import { Worker } from 'node:worker_threads';
import { createHandler } from './handler.ts';
import { createTunnel } from './tunnel.ts';

export default createHandler({ send: createTunnel(() => new Worker(new URL('./worker.mjs', import.meta.url))) });
