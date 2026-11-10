export type ProviderErrorKind = 'RETRYABLE' | 'TERMINAL';

export interface ProviderErrorOptions {
  code: string;
  kind: ProviderErrorKind;
  providerCode?: number | string;
  providerSubcode?: number | string;
  httpStatus?: number;
  retryAfterMs?: number;
  details?: Record<string, unknown>;
}

// Normalized provider failure. Processors decide between retrying and dead-lettering from kind,
// and the stored errorCode is the stable application code rather than the raw provider code.
export class ProviderError extends Error {
  readonly code: string;
  readonly kind: ProviderErrorKind;
  readonly providerCode?: number | string;
  readonly providerSubcode?: number | string;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
  readonly details?: Record<string, unknown>;

  constructor(message: string, options: ProviderErrorOptions) {
    super(message);
    this.name = 'ProviderError';
    this.code = options.code;
    this.kind = options.kind;
    this.providerCode = options.providerCode;
    this.providerSubcode = options.providerSubcode;
    this.httpStatus = options.httpStatus;
    this.retryAfterMs = options.retryAfterMs;
    this.details = options.details;
  }

  get isRetryable(): boolean {
    return this.kind === 'RETRYABLE';
  }
}

export class ProviderNotImplementedError extends ProviderError {
  constructor(provider: string, operation: string) {
    super(`${provider} does not implement ${operation}`, {
      code: 'PROVIDER_NOT_IMPLEMENTED',
      kind: 'TERMINAL',
    });
  }
}

interface MetaCodeMapping {
  code: string;
  kind: ProviderErrorKind;
}

// Meta Cloud API error codes. See the WhatsApp Cloud API error reference. Codes not listed here
// fall back to classification by HTTP status.
const META_CODES: Record<number, MetaCodeMapping> = {
  0: { code: 'AUTH_EXCEPTION', kind: 'TERMINAL' },
  1: { code: 'PROVIDER_UNKNOWN', kind: 'RETRYABLE' },
  2: { code: 'PROVIDER_UNAVAILABLE', kind: 'RETRYABLE' },
  4: { code: 'API_RATE_LIMITED', kind: 'RETRYABLE' },
  10: { code: 'PERMISSION_DENIED', kind: 'TERMINAL' },
  100: { code: 'INVALID_PARAMETER', kind: 'TERMINAL' },
  190: { code: 'TOKEN_EXPIRED', kind: 'TERMINAL' },
  368: { code: 'ACCOUNT_BLOCKED', kind: 'TERMINAL' },
  80007: { code: 'API_RATE_LIMITED', kind: 'RETRYABLE' },
  130429: { code: 'THROUGHPUT_LIMITED', kind: 'RETRYABLE' },
  130472: { code: 'EXPERIMENT_RECIPIENT', kind: 'TERMINAL' },
  131000: { code: 'PROVIDER_UNKNOWN', kind: 'RETRYABLE' },
  131005: { code: 'ACCESS_DENIED', kind: 'TERMINAL' },
  131008: { code: 'MISSING_PARAMETER', kind: 'TERMINAL' },
  131009: { code: 'INVALID_PARAMETER', kind: 'TERMINAL' },
  131016: { code: 'PROVIDER_UNAVAILABLE', kind: 'RETRYABLE' },
  131021: { code: 'RECIPIENT_IS_SENDER', kind: 'TERMINAL' },
  131026: { code: 'MESSAGE_UNDELIVERABLE', kind: 'TERMINAL' },
  131031: { code: 'ACCOUNT_LOCKED', kind: 'TERMINAL' },
  131037: { code: 'DISPLAY_NAME_NOT_APPROVED', kind: 'TERMINAL' },
  131042: { code: 'PAYMENT_ISSUE', kind: 'TERMINAL' },
  131045: { code: 'PHONE_NOT_REGISTERED', kind: 'TERMINAL' },
  131047: { code: 'REENGAGEMENT_REQUIRED', kind: 'TERMINAL' },
  131048: { code: 'SPAM_RATE_LIMITED', kind: 'RETRYABLE' },
  131049: { code: 'MARKETING_LIMIT_REACHED', kind: 'TERMINAL' },
  131051: { code: 'UNSUPPORTED_MESSAGE_TYPE', kind: 'TERMINAL' },
  131052: { code: 'MEDIA_DOWNLOAD_FAILED', kind: 'TERMINAL' },
  131053: { code: 'MEDIA_UPLOAD_FAILED', kind: 'TERMINAL' },
  131056: { code: 'PAIR_RATE_LIMITED', kind: 'RETRYABLE' },
  131057: { code: 'ACCOUNT_IN_MAINTENANCE', kind: 'RETRYABLE' },
  132000: { code: 'TEMPLATE_PARAM_MISMATCH', kind: 'TERMINAL' },
  132001: { code: 'TEMPLATE_NOT_FOUND', kind: 'TERMINAL' },
  132005: { code: 'TEMPLATE_TEXT_TOO_LONG', kind: 'TERMINAL' },
  132007: { code: 'TEMPLATE_POLICY_VIOLATION', kind: 'TERMINAL' },
  132012: { code: 'TEMPLATE_PARAM_FORMAT_MISMATCH', kind: 'TERMINAL' },
  132015: { code: 'TEMPLATE_PAUSED', kind: 'TERMINAL' },
  132016: { code: 'TEMPLATE_DISABLED', kind: 'TERMINAL' },
  132068: { code: 'FLOW_BLOCKED', kind: 'TERMINAL' },
  132069: { code: 'FLOW_THROTTLED', kind: 'RETRYABLE' },
  133000: { code: 'INCOMPLETE_DEREGISTRATION', kind: 'TERMINAL' },
  133004: { code: 'SERVER_TEMPORARILY_UNAVAILABLE', kind: 'RETRYABLE' },
  133010: { code: 'PHONE_NOT_REGISTERED', kind: 'TERMINAL' },
  135000: { code: 'PROVIDER_UNKNOWN', kind: 'RETRYABLE' },
};

export function classifyMetaError(code: number | undefined, httpStatus?: number): MetaCodeMapping {
  if (code !== undefined && META_CODES[code]) {
    return META_CODES[code];
  }
  if (httpStatus === 429 || (httpStatus !== undefined && httpStatus >= 500)) {
    return { code: 'PROVIDER_UNAVAILABLE', kind: 'RETRYABLE' };
  }
  if (httpStatus !== undefined && httpStatus >= 400) {
    return { code: 'PROVIDER_REJECTED', kind: 'TERMINAL' };
  }
  return { code: 'PROVIDER_UNKNOWN', kind: 'RETRYABLE' };
}

export interface MetaErrorBody {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    error_data?: { details?: string; messaging_product?: string };
    error_user_title?: string;
    error_user_msg?: string;
    fbtrace_id?: string;
  };
}

export function metaErrorFromResponse(httpStatus: number, body: unknown): ProviderError {
  const parsed = (body && typeof body === 'object' ? body : {}) as MetaErrorBody;
  const metaError = parsed.error ?? {};
  const mapping = classifyMetaError(metaError.code, httpStatus);
  const message =
    metaError.error_data?.details ??
    metaError.error_user_msg ??
    metaError.message ??
    `Meta API request failed with status ${httpStatus}`;
  return new ProviderError(message, {
    code: mapping.code,
    kind: mapping.kind,
    providerCode: metaError.code,
    providerSubcode: metaError.error_subcode,
    httpStatus,
    details: { fbtraceId: metaError.fbtrace_id, type: metaError.type },
  });
}

// Marks a token as no longer usable so the channel can be moved to ERROR by the caller.
export function isCredentialError(error: ProviderError): boolean {
  return error.code === 'TOKEN_EXPIRED' || error.code === 'AUTH_EXCEPTION';
}

export function toProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) {
    return error;
  }
  const message = error instanceof Error ? error.message : 'Unknown provider failure';
  return new ProviderError(message, { code: 'PROVIDER_UNKNOWN', kind: 'RETRYABLE' });
}
