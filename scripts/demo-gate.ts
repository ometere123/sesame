/**
 * Operator script for the public demo gate. Every member is fictional and every credential written
 * to demo.json is deliberately public, so the demo group offers no real anonymity.
 *
 *   ADMIN_TOKEN_FILE=... tsx scripts/demo-gate.ts create
 *   ADMIN_TOKEN_FILE=... tsx scripts/demo-gate.ts revoke   # revokes the designated test member
 *
 * This is an issuer operation from the operator's machine, so it uses direct HTTPS. Holder flows
 * never do.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { commitmentOf, newHolderSecret } from '../packages/proofs/src/index.ts';
import { actionIdFor, type Envelope } from '../packages/types/src/index.ts';

const API = process.env.SAESAME_API_URL ?? 'https://saesame-api.delealufejoel.workers.dev';
const OUT = new URL('../apps/web/src/lib/demo.json', import.meta.url);
const AUDIENCES = ['https://saesame.vercel.app', 'https://saesame-consumer.vercel.app'];
const token = readFileSync(process.env.ADMIN_TOKEN_FILE ?? '', 'utf8').trim();

async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}/v1/issuer${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const envelope = (await response.json()) as Envelope<T>;
  if (!envelope.ok) throw new Error(`${path}: ${envelope.error?.code} ${envelope.error?.message}`);
  return envelope.data as T;
}

interface Operation {
  id: string;
  kind: string;
  gate_id: string;
  status: string;
  reason: string | null;
  tx_hash: string | null;
}

async function settle(gateId: string): Promise<void> {
  const deadline = Date.now() + 6 * 60_000;
  for (;;) {
    const mine = (await api<{ operations: Operation[] }>('/operations')).operations.filter((o) => o.gate_id === gateId);
    for (const o of mine) console.log(`  ${o.kind}: ${o.status}${o.tx_hash ? ` ${o.tx_hash}` : ''}${o.reason ? ` ${o.reason}` : ''}`);
    if (mine.length && mine.every((o) => o.status === 'confirmed' || o.status === 'rejected')) {
      if (mine.some((o) => o.status === 'rejected')) throw new Error('an operation was rejected');
      return;
    }
    if (Date.now() > deadline) throw new Error('timed out waiting for the chain');
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const command = process.argv[2];

if (command === 'create') {
  const secrets = Array.from({ length: 30 }, () => newHolderSecret());
  const name = process.env.DEMO_GATE_NAME ?? 'saesame-demo';
  const created = await api<{ gateId: string; root: string }>('/gates', {
    name,
    title: 'Saesame demo research room',
    audiences: AUDIENCES,
    issuerStatement: 'Public demonstration. All members are fictional and some credentials are published for anyone to use.',
    resources: [
      {
        id: 'field-notes',
        title: 'Field notes for members',
        audiences: AUDIENCES,
        body: 'You reached this page with a zero-knowledge membership proof, over the Nym mixnet.\n\nThe service that sent it knows that an eligible member asked. It does not know which of the members that was, and it did not see your network address.\n\nThis gate is a public demonstration on BNB testnet. Nothing here is real or confidential.'
      }
    ],
    actions: [{ name: 'workshop-seat', title: 'Workshop seat', deadline: Math.floor(Date.now() / 1000) + 300 * 86_400, capacity: 500 }],
    members: secrets.map((s) => commitmentOf(s).toString())
  });
  console.log('gate', created.gateId);
  await settle(created.gateId);
  const publicOne = (label: string, index: number) => ({ label, secret: hex(secrets[index]!) });
  writeFileSync(
    OUT,
    `${JSON.stringify(
      {
        gateId: created.gateId,
        actionId: actionIdFor('workshop-seat'),
        credentials: [publicOne('Demo member A', 0), publicOne('Demo member B', 1), publicOne('Demo member C', 2), publicOne('Demo member D', 3)],
        // Fictional credentials reserved for automated live tests: one redemption each.
        spares: Array.from({ length: 10 }, (_, i) => publicOne(`Test member ${i + 1}`, 4 + i)),
        revocable: publicOne('Revocation test member', 14)
      },
      null,
      2
    )}\n`
  );
  console.log('written', OUT.pathname);
} else if (command === 'revoke') {
  const demo = JSON.parse(readFileSync(OUT, 'utf8')) as { gateId: string; revocable: { secret: string } };
  const secret = Uint8Array.from(demo.revocable.secret.match(/../g)!, (b) => parseInt(b, 16));
  console.log(await api('/revocations', { gateId: demo.gateId, commitments: [commitmentOf(secret).toString()] }));
  await settle(demo.gateId);
} else {
  throw new Error('usage: demo-gate.ts create | revoke');
}
