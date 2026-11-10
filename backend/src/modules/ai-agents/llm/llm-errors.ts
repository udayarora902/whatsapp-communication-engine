import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.errors';

// Provider failures carry a retryable flag so the processor can decide between a BullMQ
// retry (rate limits, outages, network) and an unrecoverable failure (bad request, auth).
export class LlmProviderError extends DomainError {
  constructor(
    message: string,
    readonly retryable: boolean,
    details?: Record<string, unknown>,
  ) {
    super('AI_PROVIDER_ERROR', message, HttpStatus.BAD_GATEWAY, details);
  }
}

export class LlmProviderNotConfiguredError extends DomainError {
  constructor(provider: string) {
    super(
      'AI_PROVIDER_NOT_CONFIGURED',
      `AI provider "${provider}" is not configured. Set its API key in the environment.`,
      HttpStatus.BAD_REQUEST,
      { provider },
    );
  }
}

export function isRetryableStatus(status: number | undefined): boolean {
  if (status === undefined) {
    return true;
  }
  return status === 408 || status === 429 || status >= 500;
}

export function toLlmProviderError(provider: string, error: unknown): LlmProviderError {
  if (error instanceof LlmProviderError) {
    return error;
  }
  const status = extractStatus(error);
  const message = error instanceof Error ? error.message : 'Unknown provider error';
  return new LlmProviderError(`${provider} request failed`, isRetryableStatus(status), {
    provider,
    status,
    reason: message.slice(0, 300),
  });
}

function extractStatus(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === 'number' ? status : undefined;
  }
  return undefined;
}
