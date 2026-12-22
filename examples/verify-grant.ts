/**
 * For a relying party's server: accept a Saesame access grant on your own API.
 *
 * The grant is a short-lived EdDSA token bound to your origin. It names no person. Because
 * membership can change before it expires, also require the gate's current epoch.
 */
import { createPublicKey } from 'node:crypto';
import { jwtVerify, type JWK } from 'jose';

export interface VerifiedGrant {
  gateId: string;
  epoch: number;
  resources: string[];
}

export async function verifyGrant(
  token: string,
  options: { publicKey: JWK; audience: string; gateId: string; currentEpoch: number }
): Promise<VerifiedGrant> {
  // Pin the key in your configuration. Do not fetch it per request from the party you are checking.
  const key = createPublicKey({ key: options.publicKey as import('node:crypto').JsonWebKey, format: 'jwk' });
  const { payload } = await jwtVerify(token, key, {
    issuer: 'saesame-api',
    audience: options.audience,
    algorithms: ['EdDSA'],
    typ: 'saesame-cap+jwt',
    requiredClaims: ['exp', 'aud']
  });
  if (payload.gate !== options.gateId) throw new Error('grant is for another gate');
  if (payload.epoch !== options.currentEpoch) throw new Error('membership changed since this grant was issued');
  return { gateId: options.gateId, epoch: options.currentEpoch, resources: (payload.rights as string[]) ?? [] };
}
