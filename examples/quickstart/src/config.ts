/** The hosted testnet service. For your own, set these in a .env file or in your host's settings. */
const env = import.meta.env;
export const API: string = env.VITE_SAESAME_API ?? 'https://saesame-api.delealufejoel.workers.dev';
export const RPC: string = env.VITE_SAESAME_RPC ?? 'https://bsc-testnet-rpc.publicnode.com';
export const ISSUER = (env.VITE_SAESAME_ISSUER ?? '0xC27F0982e0F170412BCE0884D08012bf6b5a05F0') as `0x${string}`;
export const CONTRACTS = {
  registry: (env.VITE_SAESAME_REGISTRY ?? '0x74055543c6feb299eec7a2c9e730eddf72d7eba8') as `0x${string}`,
  actionGate: (env.VITE_SAESAME_ACTION_GATE ?? '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1') as `0x${string}`
};
