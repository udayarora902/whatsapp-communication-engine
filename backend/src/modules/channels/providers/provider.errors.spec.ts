import {
  classifyMetaError,
  isCredentialError,
  metaErrorFromResponse,
  ProviderError,
  toProviderError,
} from './provider.errors';

describe('classifyMetaError', () => {
  it.each([
    [131026, 'MESSAGE_UNDELIVERABLE', 'TERMINAL'],
    [131047, 'REENGAGEMENT_REQUIRED', 'TERMINAL'],
    [131056, 'PAIR_RATE_LIMITED', 'RETRYABLE'],
    [130429, 'THROUGHPUT_LIMITED', 'RETRYABLE'],
    [132000, 'TEMPLATE_PARAM_MISMATCH', 'TERMINAL'],
    [100, 'INVALID_PARAMETER', 'TERMINAL'],
    [190, 'TOKEN_EXPIRED', 'TERMINAL'],
    [4, 'API_RATE_LIMITED', 'RETRYABLE'],
    [131016, 'PROVIDER_UNAVAILABLE', 'RETRYABLE'],
    [132016, 'TEMPLATE_DISABLED', 'TERMINAL'],
  ])('maps Meta code %s to %s (%s)', (code, expectedCode, kind) => {
    expect(classifyMetaError(code as number)).toEqual({ code: expectedCode, kind });
  });

  it('falls back to HTTP status when the code is unknown', () => {
    expect(classifyMetaError(999999, 500)).toEqual({
      code: 'PROVIDER_UNAVAILABLE',
      kind: 'RETRYABLE',
    });
    expect(classifyMetaError(undefined, 429)).toEqual({
      code: 'PROVIDER_UNAVAILABLE',
      kind: 'RETRYABLE',
    });
    expect(classifyMetaError(undefined, 400)).toEqual({
      code: 'PROVIDER_REJECTED',
      kind: 'TERMINAL',
    });
    expect(classifyMetaError(undefined, undefined)).toEqual({
      code: 'PROVIDER_UNKNOWN',
      kind: 'RETRYABLE',
    });
  });
});

describe('metaErrorFromResponse', () => {
  it('builds a ProviderError with provider context and the most specific message', () => {
    const error = metaErrorFromResponse(400, {
      error: {
        message: '(#131047) Re-engagement message',
        type: 'OAuthException',
        code: 131047,
        error_data: { details: 'Message failed to send because more than 24 hours have passed' },
        fbtrace_id: 'abc',
      },
    });
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.code).toBe('REENGAGEMENT_REQUIRED');
    expect(error.kind).toBe('TERMINAL');
    expect(error.isRetryable).toBe(false);
    expect(error.providerCode).toBe(131047);
    expect(error.httpStatus).toBe(400);
    expect(error.message).toMatch(/24 hours/);
    expect(error.details).toEqual({ fbtraceId: 'abc', type: 'OAuthException' });
  });

  it('copes with non JSON bodies', () => {
    const error = metaErrorFromResponse(502, 'Bad gateway');
    expect(error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(error.isRetryable).toBe(true);
    expect(error.message).toMatch(/status 502/);
  });
});

describe('helpers', () => {
  it('detects credential failures', () => {
    expect(
      isCredentialError(new ProviderError('x', { code: 'TOKEN_EXPIRED', kind: 'TERMINAL' })),
    ).toBe(true);
    expect(
      isCredentialError(new ProviderError('x', { code: 'INVALID_PARAMETER', kind: 'TERMINAL' })),
    ).toBe(false);
  });

  it('wraps unknown errors as retryable provider errors', () => {
    const wrapped = toProviderError(new Error('socket hang up'));
    expect(wrapped.code).toBe('PROVIDER_UNKNOWN');
    expect(wrapped.isRetryable).toBe(true);
    expect(wrapped.message).toBe('socket hang up');
    const original = new ProviderError('x', { code: 'TEMPLATE_PAUSED', kind: 'TERMINAL' });
    expect(toProviderError(original)).toBe(original);
  });
});
