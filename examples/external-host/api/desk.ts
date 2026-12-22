/**
 * This application's own server. It admits the bearer of a Saesame access grant after checking the
 * signature, the audience, the expiry, the issuer and that the gate's membership has not changed
 * since the grant was issued. It keeps nothing, sets no cookie and learns no identity.
 *
 * If the chain cannot be read, nobody is admitted.
 */
import { importJWK, jwtVerify } from 'jose';
import { createPublicClient, http, parseAbi, type Hex } from 'viem';
import { GRANT_KEY, REGISTRY, RPC, SITE, TRUSTED_ISSUER } from '../src/config.js';

const registry = parseAbi([
  'struct Gate { address issuer; uint64 epoch; bool paused; uint256 root; bytes32 snapshotHash; bytes32 policyHash; uint256 nonce; }',
  'function getGate(bytes32 gateId) view returns (Gate)'
]);

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const refuse = (status: number, code: string) => reply(status, { admitted: false, code });

export async function POST(request: Request): Promise<Response> {
  const token = /^Bearer ([A-Za-z0-9_.-]{20,2000})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return refuse(401, 'NO_GRANT');
  const text = await request.text();
  if (text.length > 200) return refuse(400, 'BAD_REQUEST');
  const gateId = /^\{"gateId":"(0x[0-9a-f]{1,64})"\}$/.exec(text)?.[1] as Hex | undefined;
  if (!gateId) return refuse(400, 'BAD_REQUEST');

  let grant: { gate?: unknown; epoch?: unknown; exp?: number };
  try {
    const { payload } = await jwtVerify(token, await importJWK(GRANT_KEY, 'EdDSA'), {
      issuer: 'saesame-api',
      audience: SITE,
      algorithms: ['EdDSA'],
      typ: 'saesame-cap+jwt',
      requiredClaims: ['exp', 'aud']
    });
    grant = payload;
  } catch (error) {
    return refuse(401, (error as { code?: string }).code === 'ERR_JWT_EXPIRED' ? 'EXPIRED' : 'BAD_GRANT');
  }
  // A real application also pins the gate it sells access to. This one accepts the visitor's own.
  if (grant.gate !== gateId) return refuse(403, 'OTHER_GATE');

  try {
    const chain = createPublicClient({ transport: http(RPC, { timeout: 8_000, retryCount: 1 }) });
    const gate = await chain.readContract({ address: REGISTRY, abi: registry, functionName: 'getGate', args: [gateId], blockTag: 'finalized' });
    if (gate.issuer.toLowerCase() !== TRUSTED_ISSUER.toLowerCase()) return refuse(403, 'ISSUER_UNTRUSTED');
    if (gate.paused) return refuse(403, 'PAUSED');
    if (Number(gate.epoch) !== grant.epoch) return refuse(403, 'MEMBERSHIP_CHANGED');
    return reply(200, {
      admitted: true,
      epoch: grant.epoch,
      validUntil: grant.exp,
      checked: ['signature', 'audience', 'expiry', 'gate', 'issuer on chain', 'membership epoch on chain'],
      learned: 'That the caller holds a credential in this group. No name, wallet, account or identifier was sent.'
    });
  } catch {
    return refuse(503, 'CHAIN_UNAVAILABLE');
  }
}
