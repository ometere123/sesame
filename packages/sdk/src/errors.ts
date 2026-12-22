import { ERRORS, type AdmissionPuzzle, type ErrorCode } from '@saesame/types';

/** Service error codes plus the checks the client makes itself. */
export type ClientErrorCode =
  | ErrorCode
  | 'ARTIFACT_MISMATCH'
  | 'SNAPSHOT_INVALID'
  | 'SNAPSHOT_DIGEST_MISMATCH'
  | 'POLICY_DIGEST_MISMATCH'
  | 'WRONG_CHAIN'
  | 'BAD_PASSPHRASE';

/** Every failure means nothing was granted. */
export class SaesameError extends Error {
  readonly code: ClientErrorCode;
  readonly retryable: boolean;
  /** Set on ADMISSION_REQUIRED: the work the service asks for. See withAdmission. */
  readonly admission?: AdmissionPuzzle;
  constructor(code: ClientErrorCode, message?: string, options?: { cause?: unknown; admission?: AdmissionPuzzle | undefined }) {
    const known = ERRORS[code as ErrorCode] as readonly [number, boolean, string] | undefined;
    super(message ?? known?.[2] ?? code, options);
    this.name = 'SaesameError';
    this.code = code;
    this.retryable = known?.[1] ?? false;
    if (options?.admission) this.admission = options.admission;
  }
}
