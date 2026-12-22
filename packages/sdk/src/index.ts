export { createSaesameClient, type Access, type Claim, type ClientConfig, type GateInfo, type ProofArtifactBytes, type SaesameClient, type ServiceHealth } from './client.ts';
export { createIssuerClient, type IssuerClient, type IssuerEpoch, type IssuerGate, type IssuerGateDetail, type IssuerOperation, type NewGate } from './issuer.ts';
export { sealCredential, openCredential, sealRecord, openRecord, type SealedCredential, type SealedRecord } from './vault.ts';
export { SaesameError, type ClientErrorCode } from './errors.ts';
export { withAdmission } from './admission.ts';
export type { Flow, StepEvent, StepListener } from './http.ts';
export { createPrivacyTransport, TransportError, type PrivacyTransport, type TransportConfig, type TransportEvent, type TunnelStatus, type MixDriver } from '@saesame/nym-transport';
export { newHolderSecret, commitmentOf, verifySnapshot, ARTIFACT_SHA256 } from '@saesame/proofs';
export { CHAIN_ID, TREE_DEPTH, MAX_MEMBERS, ERRORS, LOGIN_PROTOCOL, actionIdFor, documentHash, solveAdmission, type AdmissionPuzzle, type AdmissionWork, type ErrorCode, type Policy, type RedemptionStatus, type RedemptionView, type ResourceView } from '@saesame/types';
