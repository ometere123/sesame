import relayers from './relayers.json';

/** Public values of the BNB testnet deployment. Nothing here is secret. The variables are for your own copy: see docs/DEPLOY.md. */
export const DEPLOYMENT = {
  chainId: 97,
  chainName: 'BNB Smart Chain testnet',
  apiUrl: process.env.NEXT_PUBLIC_SAESAME_API_URL ?? 'https://saesame-api.delealufejoel.workers.dev',
  rpcUrl: process.env.NEXT_PUBLIC_SAESAME_RPC_URL ?? 'https://bsc-testnet-rpc.publicnode.com',
  explorer: 'https://testnet.bscscan.com',
  contracts: {
    registry: '0x74055543c6feb299eec7a2c9e730eddf72d7eba8',
    actionGate: '0x5afcb214d7bcdc4a5c5e6083348e8dad7ce105f1',
    verifier: '0x00e1e9621b390e9c72262f83546c021af9eb525d'
  },
  trustedIssuers: [(process.env.NEXT_PUBLIC_SAESAME_ISSUER ?? '0xC27F0982e0F170412BCE0884D08012bf6b5a05F0') as `0x${string}`],
  relayers: process.env.NEXT_PUBLIC_SAESAME_RELAYERS?.split(',') ?? relayers,
  siteOrigin: process.env.NEXT_PUBLIC_SAESAME_SITE ?? 'https://saesame.vercel.app',
  consumerOrigin: 'https://saesame-consumer.vercel.app',
  repository: 'https://github.com/ometere123/sesame'
} as const;
