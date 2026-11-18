import { createHash, timingSafeEqual } from 'node:crypto';
import { SsoConnection } from '@prisma/client';
import { SsoConfig } from '../sso-config';

// An identity asserted by a verified IdP response, ready for provisioning. state is the value the
// browser received from /auth/sso/start and must present again at the code exchange.
export interface VerifiedSsoIdentity {
  connection: SsoConnection;
  config: SsoConfig;
  protocol: 'OIDC' | 'SAML';
  subject: string;
  email: string;
  fullName?: string;
  state: string;
}

export interface SsoStartResult {
  redirectUrl: string;
  state: string;
}

export function hashState(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
