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
