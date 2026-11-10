import { HttpException, HttpStatus } from '@nestjs/common';

export class DomainError extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    readonly details?: Record<string, unknown>,
  ) {
    super({ code, message, details }, status);
  }
}

export class NotFoundDomainError extends DomainError {
  constructor(resource: string, id?: string) {
    super('NOT_FOUND', id ? `${resource} ${id} was not found` : `${resource} was not found`, HttpStatus.NOT_FOUND);
  }
}

export class ConflictDomainError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('CONFLICT', message, HttpStatus.CONFLICT, details);
  }
}

export class ForbiddenDomainError extends DomainError {
  constructor(message = 'You do not have permission to perform this action') {
    super('FORBIDDEN', message, HttpStatus.FORBIDDEN);
  }
}

export class ValidationDomainError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('VALIDATION_FAILED', message, HttpStatus.UNPROCESSABLE_ENTITY, details);
  }
}

export class RateLimitedDomainError extends DomainError {
  constructor(message = 'Too many requests') {
    super('RATE_LIMITED', message, HttpStatus.TOO_MANY_REQUESTS);
  }
}

export class InvalidStateDomainError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('INVALID_STATE', message, HttpStatus.CONFLICT, details);
  }
}

export class ProviderDomainError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('PROVIDER_ERROR', message, HttpStatus.BAD_GATEWAY, details);
  }
}
