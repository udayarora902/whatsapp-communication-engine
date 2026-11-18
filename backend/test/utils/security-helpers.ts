import { generateTotp } from '../../src/modules/auth/mfa/totp';
import { TestApp } from './test-app';

export const PASSWORD = 'super-secret-password-1';

// Codes for later steps let a test use a fresh step after enabling MFA, independent of how close
// the clock is to a step boundary. The verifier accepts one step either side.
export function totp(secret: string, stepOffset = 0): string {
  return generateTotp(secret, Date.now() + stepOffset * 30000);
}

export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export async function enableMfa(
  t: TestApp,
  accessToken: string,
): Promise<{ secret: string; recoveryCodes: string[] }> {
  const setup = await t.http().post('/api/v1/auth/mfa/setup').set(bearer(accessToken)).expect(200);
  const secret = setup.body.secret as string;
  const enabled = await t
    .http()
    .post('/api/v1/auth/mfa/enable')
    .set(bearer(accessToken))
    .send({ code: totp(secret) })
    .expect(200);
  return { secret, recoveryCodes: enabled.body.recoveryCodes as string[] };
}

export async function register(
  t: TestApp,
  email: string,
): Promise<{ userId: string; accessToken: string; refreshToken: string }> {
  const res = await t
    .http()
    .post('/api/v1/auth/register')
    .send({ email, password: PASSWORD, fullName: 'Member' })
    .expect(201);
  return {
    userId: res.body.user.id,
    accessToken: res.body.tokens.accessToken,
    refreshToken: res.body.tokens.refreshToken,
  };
}

// Invites email into the owner's organization and accepts with the given access token.
export async function inviteAndAccept(
  t: TestApp,
  ownerHeaders: Record<string, string>,
  email: string,
  accessToken: string,
  role = 'support_agent',
): Promise<void> {
  const invite = await t
    .http()
    .post('/api/v1/members/invitations')
    .set(ownerHeaders)
    .send({ email, role })
    .expect(201);
  await t
    .http()
    .post('/api/v1/organizations/invitations/accept')
    .set(bearer(accessToken))
    .send({ token: invite.body.token })
    .expect(200);
}

// Turns an existing user into a platform administrator with MFA and a fresh step-up on the given
// session, which operator endpoints require. Returns the TOTP secret.
export async function makeSteppedUpAdmin(
  t: TestApp,
  userId: string,
  accessToken: string,
): Promise<string> {
  await t.prisma.user.update({ where: { id: userId }, data: { isPlatformAdmin: true } });
  await t.redis.deleteByPattern(`${t.redis.keyPrefix}:cache:user-security:${userId}`);
  const { secret } = await enableMfa(t, accessToken);
  await t
    .http()
    .post('/api/v1/auth/mfa/step-up')
    .set(bearer(accessToken))
    .send({ code: totp(secret, 1) })
    .expect(200);
  return secret;
}

export interface SsoAttempt {
  location: string;
  code?: string;
  error?: string;
  state: string;
}

// Starts SSO for an email and returns the browser state plus the IdP redirect URL.
export async function startSso(
  t: TestApp,
  email: string,
): Promise<{ redirectUrl: string; state: string }> {
  const res = await t.http().get('/api/v1/auth/sso/start').query({ email }).expect(200);
  return res.body as { redirectUrl: string; state: string };
}

// Reads the one time code or the error code from the frontend redirect of an SSO callback.
export function readSsoRedirect(location: string, state: string): SsoAttempt {
  const url = new URL(location);
  return {
    location,
    state,
    code: url.searchParams.get('code') ?? undefined,
    error: url.searchParams.get('error') ?? undefined,
  };
}

export function exchangeSso(t: TestApp, attempt: SsoAttempt) {
  return t
    .http()
    .post('/api/v1/auth/sso/exchange')
    .send({ code: attempt.code, state: attempt.state });
}
