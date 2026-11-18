import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain.errors';

export class SsoError extends DomainError {
  constructor(
    code: string,
    message: string,
    status: HttpStatus,
    details?: Record<string, unknown>,
  ) {
    super(code, message, status, details);
  }
}

export const ssoErrors = {
  notConfigured: () =>
    new SsoError(
      'SSO_NOT_CONFIGURED',
      'Single sign-on is not set up for this email domain',
      HttpStatus.NOT_FOUND,
    ),
  stateInvalid: () =>
    new SsoError(
      'SSO_STATE_INVALID',
      'The sign-in request expired or was already used. Start again.',
      HttpStatus.BAD_REQUEST,
    ),
  codeInvalid: () =>
    new SsoError(
      'SSO_CODE_INVALID',
      'The sign-in code is invalid or expired',
      HttpStatus.BAD_REQUEST,
    ),
  tokenInvalid: (reason: string) =>
    new SsoError(
      'SSO_TOKEN_INVALID',
      'The identity provider response could not be verified',
      HttpStatus.UNAUTHORIZED,
      { reason },
    ),
  samlInvalid: (reason: string) =>
    new SsoError(
      'SSO_SAML_INVALID',
      'The SAML response could not be verified',
      HttpStatus.UNAUTHORIZED,
      { reason },
    ),
  replay: () =>
    new SsoError(
      'SSO_REPLAY',
      'This sign-in response was already used or was not requested here',
      HttpStatus.UNAUTHORIZED,
    ),
  providerError: (details?: Record<string, unknown>) =>
    new SsoError(
      'SSO_PROVIDER_ERROR',
      'The identity provider returned an error',
      HttpStatus.BAD_GATEWAY,
      details,
    ),
  emailNotVerified: () =>
    new SsoError(
      'SSO_EMAIL_NOT_VERIFIED',
      'The identity provider has not verified this email',
      HttpStatus.FORBIDDEN,
    ),
  domainNotAllowed: () =>
    new SsoError(
      'SSO_DOMAIN_NOT_ALLOWED',
      'The email domain is not verified for this connection',
      HttpStatus.FORBIDDEN,
    ),
  notProvisioned: () =>
    new SsoError(
      'SSO_USER_NOT_PROVISIONED',
      'Your account has not been provisioned for this organization. Ask an administrator for access.',
      HttpStatus.FORBIDDEN,
    ),
  platformAdmin: () =>
    new SsoError(
      'SSO_NOT_ALLOWED_FOR_PLATFORM_ADMIN',
      'Platform administrators sign in with a password and MFA',
      HttpStatus.FORBIDDEN,
    ),
  configInvalid: (message: string, details?: Record<string, unknown>) =>
    new SsoError('SSO_CONFIG_INVALID', message, HttpStatus.UNPROCESSABLE_ENTITY, details),
  domainTaken: (domains: string[]) =>
    new SsoError(
      'SSO_DOMAIN_TAKEN',
      'A domain is already claimed by another active SSO connection',
      HttpStatus.CONFLICT,
      { domains },
    ),
  domainUnverified: () =>
    new SsoError(
      'SSO_DOMAIN_UNVERIFIED',
      'Verify at least one domain before enforcing SSO',
      HttpStatus.CONFLICT,
    ),
  verificationFailed: (domain: string) =>
    new SsoError(
      'SSO_DOMAIN_VERIFICATION_FAILED',
      'The verification TXT record was not found',
      HttpStatus.UNPROCESSABLE_ENTITY,
      { domain },
    ),
};
