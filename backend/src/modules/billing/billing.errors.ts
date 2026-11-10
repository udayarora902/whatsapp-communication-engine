import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain.errors';

export class UsageLimitExceededError extends DomainError {
  constructor(details: Record<string, unknown>) {
    super(
      'USAGE_LIMIT_EXCEEDED',
      'The plan limit for this meter has been reached for the current period',
      HttpStatus.PAYMENT_REQUIRED,
      details,
    );
  }
}

export class SubscriptionInactiveError extends DomainError {
  constructor(details: Record<string, unknown>) {
    super(
      'SUBSCRIPTION_INACTIVE',
      'The subscription is not active. Choose a plan to continue.',
      HttpStatus.PAYMENT_REQUIRED,
      details,
    );
  }
}

export class PlanLimitExceededError extends DomainError {
  constructor(details: Record<string, unknown>) {
    super(
      'PLAN_LIMIT_EXCEEDED',
      'The plan limit for this resource has been reached. Upgrade to add more.',
      HttpStatus.PAYMENT_REQUIRED,
      details,
    );
  }
}

export class PlanNotFoundError extends DomainError {
  constructor(planKey: string) {
    super('PLAN_NOT_FOUND', `Plan ${planKey} is not available`, HttpStatus.NOT_FOUND, { planKey });
  }
}

export class InvalidWebhookSignatureError extends DomainError {
  constructor(provider: string) {
    super('INVALID_SIGNATURE', 'Webhook signature verification failed', HttpStatus.UNAUTHORIZED, {
      provider,
    });
  }
}

export class PaymentProviderUnavailableError extends DomainError {
  constructor(provider: string) {
    super(
      'PAYMENT_PROVIDER_UNAVAILABLE',
      `Payment provider ${provider} is not configured`,
      HttpStatus.NOT_FOUND,
      {
        provider,
      },
    );
  }
}
