/** Short-lived, audience-bound access grants. Deliberately carries no subject or credential id. */
import { SignJWT, importJWK, jwtVerify, type JWK } from 'jose';
import { CAPABILITY_TTL_SECONDS } from '@saesame/types';
import { ApiError, now, randomToken, type Env } from './env.ts';

const ISSUER = 'saesame-api';

export interface Grant {
  audience: string;
  gateId: string;
  epoch: number;
  policyHash: string;
  resources: string[];
}

function jwkOf(env: Env): JWK {
  if (!env.CAPABILITY_SIGNING_PRIVATE_KEY) throw new ApiError('NOT_CONFIGURED');
  return JSON.parse(env.CAPABILITY_SIGNING_PRIVATE_KEY) as JWK;
}

export function capabilityPublicJwk(env: Env): JWK {
  const { d: _private, key_ops: _ops, ...rest } = jwkOf(env);
  return rest;
}

export async function issueCapability(env: Env, grant: Grant): Promise<{ token: string; expiresAt: number }> {
  const key = await importJWK(jwkOf(env), 'EdDSA');
  const issuedAt = now();
  const expiresAt = issuedAt + CAPABILITY_TTL_SECONDS;
  const token = await new SignJWT({ gate: grant.gateId, epoch: grant.epoch, pv: grant.policyHash, rights: grant.resources })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'saesame-cap+jwt' })
    .setIssuer(ISSUER)
    .setAudience(grant.audience)
    .setIssuedAt(issuedAt)
    .setNotBefore(issuedAt)
    .setExpirationTime(expiresAt)
    .setJti(randomToken())
    .sign(key);
  return { token, expiresAt };
}

export async function verifyCapability(env: Env, token: string): Promise<Grant> {
  const key = await importJWK(capabilityPublicJwk(env), 'EdDSA');
  try {
    const { payload } = await jwtVerify(token, key, { issuer: ISSUER, algorithms: ['EdDSA'], typ: 'saesame-cap+jwt', requiredClaims: ['exp', 'aud'] });
    if (typeof payload.aud !== 'string' || typeof payload.gate !== 'string' || typeof payload.epoch !== 'number' || typeof payload.pv !== 'string' || !Array.isArray(payload.rights)) {
      throw new ApiError('UNAUTHORIZED');
    }
    return { audience: payload.aud, gateId: payload.gate, epoch: payload.epoch, policyHash: payload.pv, resources: payload.rights.map(String) };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError((error as { code?: string }).code === 'ERR_JWT_EXPIRED' ? 'CAPABILITY_EXPIRED' : 'UNAUTHORIZED');
  }
}
