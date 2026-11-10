import { TestApp } from './utils/test-app';
import {
  bearer,
  enableMfa,
  inviteAndAccept,
  PASSWORD,
  register,
  totp,
} from './utils/security-helpers';

describe('Security: MFA, lockout, sessions and credentials (e2e)', () => {
  const t = new TestApp();

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
  });

  afterAll(async () => {
    await t.close();
  });

  const login = (email: string, password = PASSWORD) =>
    t.http().post('/api/v1/auth/login').send({ email, password });

  it('enrols MFA, challenges logins, rejects replayed codes and honours recovery codes', async () => {
    const owner = await t.createTenant({ email: 'mfa-owner@example.com' });
    const status = await t
      .http()
      .get('/api/v1/auth/mfa')
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(status.body.enabled).toBe(false);

    const setup = await t
      .http()
      .post('/api/v1/auth/mfa/setup')
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(setup.body.otpauthUrl).toMatch(
      /^otpauth:\/\/totp\/WhatsApp%20Communication%20Engine:mfa-owner%40example\.com\?secret=/,
    );
    const stored = await t.prisma.user.findUniqueOrThrow({ where: { id: owner.userId } });
    expect(stored.mfaSecretCiphertext).not.toContain(setup.body.secret);
    expect(stored.mfaEnabledAt).toBeNull();

    const bad = await t
      .http()
      .post('/api/v1/auth/mfa/enable')
      .set(bearer(owner.accessToken))
      .send({ code: totp(setup.body.secret, 5) })
      .expect(401);
    expect(bad.body.error.code).toBe('MFA_CODE_INVALID');
    const enabled = await t
      .http()
      .post('/api/v1/auth/mfa/enable')
      .set(bearer(owner.accessToken))
      .send({ code: totp(setup.body.secret) })
      .expect(200);
    expect(enabled.body.recoveryCodes).toHaveLength(10);
    const secret = setup.body.secret as string;

    const challenge = await login('mfa-owner@example.com').expect(200);
    expect(challenge.body).toEqual(expect.objectContaining({ mfaRequired: true }));
    expect(challenge.body.tokens).toBeUndefined();

    const nextCode = totp(secret, 1);
    const done = await t
      .http()
      .post('/api/v1/auth/login/mfa')
      .send({ mfaToken: challenge.body.mfaToken, code: nextCode })
      .expect(200);
    expect(done.body.tokens.accessToken).toBeDefined();
    await t
      .http()
      .post('/api/v1/auth/login/mfa')
      .send({ mfaToken: challenge.body.mfaToken, code: nextCode })
      .expect(401);

    const second = await login('mfa-owner@example.com').expect(200);
    const replay = await t
      .http()
      .post('/api/v1/auth/login/mfa')
      .send({ mfaToken: second.body.mfaToken, code: nextCode })
      .expect(401);
    expect(replay.body.error.code).toBe('MFA_CODE_INVALID');

    const [recovery] = enabled.body.recoveryCodes as string[];
    const viaRecovery = await t
      .http()
      .post('/api/v1/auth/login/mfa')
      .send({ mfaToken: second.body.mfaToken, recoveryCode: recovery.toUpperCase() })
      .expect(200);
    expect(viaRecovery.body.tokens.refreshToken).toBeDefined();
    const third = await login('mfa-owner@example.com').expect(200);
    await t
      .http()
      .post('/api/v1/auth/login/mfa')
      .send({ mfaToken: third.body.mfaToken, recoveryCode: recovery })
      .expect(401);
    const after = await t.http().get('/api/v1/auth/mfa').set(bearer(owner.accessToken)).expect(200);
    expect(after.body).toEqual(
      expect.objectContaining({ enabled: true, recoveryCodesRemaining: 9 }),
    );

    // Every step inside the window has been used; forgetting the last step simulates time passing.
    await t.redis.del(t.redis.key('auth', 'mfa-step', owner.userId));
    const regenerated = await t
      .http()
      .post('/api/v1/auth/mfa/recovery-codes/regenerate')
      .set(bearer(owner.accessToken))
      .send({ code: totp(secret) })
      .expect(200);
    expect(regenerated.body.recoveryCodes).toHaveLength(10);

    await t
      .http()
      .post('/api/v1/auth/mfa/disable')
      .set(bearer(owner.accessToken))
      .send({ recoveryCode: regenerated.body.recoveryCodes[0], password: 'wrong-password-123' })
      .expect(401);
    await t
      .http()
      .post('/api/v1/auth/mfa/disable')
      .set(bearer(owner.accessToken))
      .send({ recoveryCode: regenerated.body.recoveryCodes[0], password: PASSWORD })
      .expect(204);
    const plain = await login('mfa-owner@example.com').expect(200);
    expect(plain.body.tokens.accessToken).toBeDefined();

    const actions = await t.prisma.auditLog.findMany({
      where: { actorUserId: owner.userId, action: { startsWith: 'auth.mfa' } },
      select: { action: true },
    });
    expect(actions.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'auth.mfa_enabled',
        'auth.mfa_disabled',
        'auth.mfa_challenge_issued',
      ]),
    );
  });

  it('blocks members without MFA when the organization requires it', async () => {
    const owner = await t.createTenant({ email: 'require-owner@example.com' });
    const member = await register(t, 'require-member@example.com');
    await inviteAndAccept(t, owner.headers, 'require-member@example.com', member.accessToken);
    const memberHeaders = {
      ...bearer(member.accessToken),
      'x-organization-id': owner.organizationId,
    };
    const settings = { settings: { security: { requireMfa: true } } };
    const orgPath = `/api/v1/organizations/${owner.organizationId}`;

    const refused = await t.http().patch(orgPath).set(owner.headers).send(settings).expect(409);
    expect(refused.body.error.code).toBe('MFA_SETUP_REQUIRED');
    await enableMfa(t, owner.accessToken);
    await t.http().patch(orgPath).set(memberHeaders).send(settings).expect(403);
    await t.http().patch(orgPath).set(owner.headers).send(settings).expect(200);

    const blocked = await t.http().get(`${orgPath}/current`).set(memberHeaders).expect(403);
    expect(blocked.body.error.code).toBe('MFA_REQUIRED');
    await t.http().get(`${orgPath}/current`).set(owner.headers).expect(200);
    await t.http().get('/api/v1/auth/me').set(memberHeaders).expect(200);

    await enableMfa(t, member.accessToken);
    await t.http().get(`${orgPath}/current`).set(memberHeaders).expect(200);
  });

  it('locks an account after repeated failures and keeps unknown emails generic', async () => {
    const tenant = await t.createTenant({ email: 'lockout@example.com' });
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const res = await login('lockout@example.com', 'wrong-password-123').expect(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    const locked = await login('lockout@example.com', 'wrong-password-123').expect(423);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(locked.body.error.details.retryAfter).toBeGreaterThan(800);
    await login('lockout@example.com').expect(423);

    const unknown = await login('nobody-here@example.com').expect(401);
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');

    const audit = await t.prisma.auditLog.findMany({
      where: { actorUserId: tenant.userId, action: { in: ['auth.login_failed', 'auth.locked'] } },
    });
    expect(audit.filter((a) => a.action === 'auth.login_failed')).toHaveLength(5);
    expect(audit.filter((a) => a.action === 'auth.locked')).toHaveLength(1);

    await t.prisma.user.update({
      where: { id: tenant.userId },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    await login('lockout@example.com').expect(200);
    const reset = await t.prisma.user.findUniqueOrThrow({ where: { id: tenant.userId } });
    expect(reset.failedLoginCount).toBe(0);
  });

  it('lists sessions and revokes one family including its access token', async () => {
    const tenant = await t.createTenant({ email: 'sessions@example.com' });
    const other = await t
      .http()
      .post('/api/v1/auth/login')
      .set('user-agent', 'second-device')
      .send({ email: 'sessions@example.com', password: PASSWORD })
      .expect(200);
    const list = await t
      .http()
      .get('/api/v1/auth/sessions')
      .set(bearer(tenant.accessToken))
      .expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    const target = list.body.find(
      (s: { userAgent: string | null }) => s.userAgent === 'second-device',
    );
    expect(target.current).toBe(false);

    await t
      .http()
      .delete(`/api/v1/auth/sessions/${target.id}`)
      .set(bearer(tenant.accessToken))
      .expect(204);
    const revoked = await t
      .http()
      .get('/api/v1/auth/me')
      .set(bearer(other.body.tokens.accessToken))
      .expect(401);
    expect(revoked.body.error.code).toBe('TOKEN_REVOKED');
    await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: other.body.tokens.refreshToken })
      .expect(401);
    await t.http().get('/api/v1/auth/me').set(bearer(tenant.accessToken)).expect(200);

    const stranger = await t.createTenant();
    await t
      .http()
      .delete(`/api/v1/auth/sessions/${list.body[0].id}`)
      .set(bearer(stranger.accessToken))
      .expect(404);
  });

  it('rejects access tokens issued before a password change or reset', async () => {
    const tenant = await t.createTenant({ email: 'pw-change@example.com' });
    await t
      .http()
      .post('/api/v1/auth/change-password')
      .set(bearer(tenant.accessToken))
      .send({ currentPassword: PASSWORD, newPassword: 'another-password-22' })
      .expect(204);
    const stale = await t.http().get('/api/v1/auth/me').set(bearer(tenant.accessToken)).expect(401);
    expect(stale.body.error.code).toBe('TOKEN_REVOKED');
    await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tenant.refreshToken })
      .expect(401);
    const fresh = await login('pw-change@example.com', 'another-password-22').expect(200);
    await t.http().get('/api/v1/auth/me').set(bearer(fresh.body.tokens.accessToken)).expect(200);

    const forgot = await t
      .http()
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'pw-change@example.com' })
      .expect(202);
    expect(forgot.body.resetToken).toBeDefined();
    const unknown = await t
      .http()
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'ghost@example.com' })
      .expect(202);
    expect(unknown.body).toEqual({ accepted: true });
    await t
      .http()
      .post('/api/v1/auth/reset-password')
      .send({ token: forgot.body.resetToken, password: 'third-password-333' })
      .expect(204);
    await t.http().get('/api/v1/auth/me').set(bearer(fresh.body.tokens.accessToken)).expect(401);
    await login('pw-change@example.com', 'third-password-333').expect(200);
  });
});
