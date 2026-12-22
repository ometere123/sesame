/**
 * Public values of the BNB testnet deployment. An integrator pins these in its own code rather than
 * asking the service it is checking.
 */
export const API = 'https://saesame-api.delealufejoel.workers.dev';
export const RPC = 'https://bsc-testnet-rpc.publicnode.com';
/** This application's own server. It must be listed in a gate's policy to accept its grants. */
export const SITE = 'https://saesame-consumer.vercel.app';
export const REGISTRY = '0x74055543c6feb299eec7a2c9e730eddf72d7eba8';
export const ACTION_GATE = '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1';
export const TRUSTED_ISSUER = '0xC27F0982e0F170412BCE0884D08012bf6b5a05F0';
/** The service's public grant key, from the `capabilityKey` field of its health response. */
export const GRANT_KEY = { kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA', x: 'Sr9JQ3JSaSZm8eAXpGy7OSziMkTFbCKSaufoR70Scpc' } as const;
