export type SamlFailure =
  | 'MALFORMED'
  | 'SIGNATURE_INVALID'
  | 'UNSIGNED'
  | 'STATUS_NOT_SUCCESS'
  | 'ISSUER_MISMATCH'
  | 'AUDIENCE_MISMATCH'
  | 'RECIPIENT_MISMATCH'
  | 'DESTINATION_MISMATCH'
  | 'IN_RESPONSE_TO_MISMATCH'
  | 'NOT_YET_VALID'
  | 'EXPIRED'
  | 'SUBJECT_MISSING'
  | 'EMAIL_MISSING'
  | 'CERTIFICATE_EXPIRED';

// Pure validation failures. The login service maps them to a DomainError; the reason is safe to
// show and to audit because it never contains assertion content.
export class SamlValidationError extends Error {
  constructor(
    readonly reason: SamlFailure,
    message: string,
  ) {
    super(message);
    this.name = 'SamlValidationError';
  }
}
