import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain.errors';

export class InvalidCredentialsError extends DomainError {
  constructor(message = 'Invalid email or password') {
    super('INVALID_CREDENTIALS', message, HttpStatus.UNAUTHORIZED);
  }
}

export class AccountLockedError extends DomainError {
  constructor(retryAfter: number) {
    super(
      'ACCOUNT_LOCKED',
      'Too many failed sign-in attempts. Try again later.',
      HttpStatus.LOCKED,
      { retryAfter },
    );
  }
}

export class AccountDisabledError extends DomainError {
  constructor() {
    super('ACCOUNT_DISABLED', 'This account has been disabled', HttpStatus.FORBIDDEN);
  }
}

export class MfaCodeInvalidError extends DomainError {
  constructor() {
    super('MFA_CODE_INVALID', 'The verification code is invalid', HttpStatus.UNAUTHORIZED);
  }
}

export class MfaStateError extends DomainError {
  constructor(code: string, message: string) {
    super(code, message, HttpStatus.CONFLICT);
  }
}
