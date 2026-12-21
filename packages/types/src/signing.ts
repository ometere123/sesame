/** EIP-712 data the issuer key signs. Gas is paid by the relayer; the issuer holds no funds. */
import type { Address, Hex } from 'viem';

const domain = (name: string, verifyingContract: Address, chainId: number) => ({ name, version: '1', chainId, verifyingContract }) as const;

export const registryTypes = {
  CreateGate: [
    { name: 'salt', type: 'bytes32' },
    { name: 'root', type: 'uint256' },
    { name: 'snapshotHash', type: 'bytes32' },
    { name: 'policyHash', type: 'bytes32' }
  ],
  AdvanceRoot: [
    { name: 'gateId', type: 'bytes32' },
    { name: 'expectedOldRoot', type: 'uint256' },
    { name: 'expectedEpoch', type: 'uint64' },
    { name: 'nextRoot', type: 'uint256' },
    { name: 'nextSnapshotHash', type: 'bytes32' },
    { name: 'nonce', type: 'uint256' }
  ],
  SetPolicy: [
    { name: 'gateId', type: 'bytes32' },
    { name: 'policyHash', type: 'bytes32' },
    { name: 'nonce', type: 'uint256' }
  ],
  SetPaused: [
    { name: 'gateId', type: 'bytes32' },
    { name: 'paused', type: 'bool' },
    { name: 'nonce', type: 'uint256' }
  ]
} as const;

export const actionGateTypes = {
  RegisterAction: [
    { name: 'gateId', type: 'bytes32' },
    { name: 'actionId', type: 'bytes32' },
    { name: 'deadline', type: 'uint64' },
    { name: 'capacity', type: 'uint32' }
  ]
} as const;

export const registryDomain = (registry: Address, chainId: number) => domain('SaesameGateRegistry', registry, chainId);
export const actionGateDomain = (actionGate: Address, chainId: number) => domain('SaesameActionGate', actionGate, chainId);
export type Signature = Hex;
