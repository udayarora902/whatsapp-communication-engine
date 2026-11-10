import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain.errors';

export class UnsupportedProviderError extends DomainError {
  constructor(provider: string) {
    super('UNSUPPORTED_PROVIDER', `Provider ${provider} is not supported`, HttpStatus.BAD_REQUEST);
  }
}

export class ConnectorNotImplementedError extends DomainError {
  constructor(provider: string, operation: string) {
    super(
      'NOT_IMPLEMENTED',
      `${provider} does not support ${operation} yet`,
      HttpStatus.NOT_IMPLEMENTED,
    );
  }
}

export class WebhookSignatureInvalidError extends DomainError {
  constructor() {
    super('WEBHOOK_SIGNATURE_INVALID', 'Webhook signature is invalid', HttpStatus.UNAUTHORIZED);
  }
}

export class OAuthStateInvalidError extends DomainError {
  constructor() {
    super('OAUTH_STATE_INVALID', 'OAuth state is missing or expired', HttpStatus.BAD_REQUEST);
  }
}

export class IntegrationCredentialsInvalidError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('INTEGRATION_CREDENTIALS_INVALID', message, HttpStatus.UNPROCESSABLE_ENTITY, details);
  }
}

// Thrown by the event processor when the failure is transient and BullMQ should retry.
export class IntegrationRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IntegrationRetryableError';
  }
}

export function isRetryableFailure(error: unknown): boolean {
  if (error instanceof IntegrationRetryableError) {
    return true;
  }
  if (error instanceof DomainError) {
    return false;
  }
  const code = (error as { code?: string }).code;
  // Prisma connectivity and unique constraint races are worth a retry, validation is not.
  return code === undefined || code.startsWith('P1') || code === 'P2034' || code === 'ECONNRESET';
}
