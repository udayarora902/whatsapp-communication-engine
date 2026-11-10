import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUES } from '../src/infra/queue/queue-names';
import { BillingService } from '../src/modules/billing/billing.service';
import { TestApp } from './utils/test-app';
import { bearer, inviteAndAccept, register } from './utils/security-helpers';

describe('Security: API keys, seat limits and email delivery (e2e)', () => {
  const t = new TestApp();

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
  });

  afterAll(async () => {
    await t.close();
  });

  it('enforces the API key IP allowlist and validates entries', async () => {
    const owner = await t.createTenant();
    await t
      .http()
      .post('/api/v1/api-keys')
      .set(owner.headers)
      .send({ name: 'bad', scopes: ['contacts:read'], allowedIps: ['10.0.0.0/33'] })
      .expect(400);

    const created = await t
      .http()
      .post('/api/v1/api-keys')
      .set(owner.headers)
      .send({
        name: 'office',
        scopes: ['contacts:read'],
        allowedIps: ['10.0.0.0/8', '2001:db8::/32'],
      })
      .expect(201);
    expect(created.body.apiKey.allowedIps).toEqual(['10.0.0.0/8', '2001:db8::/32']);
    const secret = created.body.secret as string;

    const denied = await t.http().get('/api/v1/contacts').set('x-api-key', secret).expect(403);
    expect(denied.body.error.code).toBe('IP_NOT_ALLOWED');
    const audit = await t.prisma.auditLog.count({
      where: { organizationId: owner.organizationId, action: 'api_key.ip_denied' },
    });
    expect(audit).toBe(1);

    // Supertest connects over loopback, reported as 127.0.0.1, ::ffff:127.0.0.1 or ::1.
    const updated = await t
      .http()
      .patch(`/api/v1/api-keys/${created.body.apiKey.id}`)
      .set(owner.headers)
      .send({ allowedIps: ['127.0.0.1', '::1'], name: 'loopback', rateLimitPerMinute: 120 })
      .expect(200);
    expect(updated.body).toEqual(
      expect.objectContaining({
        name: 'loopback',
        rateLimitPerMinute: 120,
        allowedIps: ['127.0.0.1', '::1'],
      }),
    );
    await t.http().get('/api/v1/contacts').set('x-api-key', secret).expect(200);

    await t
      .http()
      .patch(`/api/v1/api-keys/${created.body.apiKey.id}`)
      .set(owner.headers)
      .send({ scopes: ['billing:manage'] })
      .expect(400);
    await t
      .http()
      .patch(`/api/v1/api-keys/${created.body.apiKey.id}`)
      .set(owner.headers)
      .send({ allowedIps: [] })
      .expect(200);
    await t.http().get('/api/v1/contacts').set('x-api-key', secret).expect(200);
  });

  it('rotates an API key, revoking the old secret', async () => {
    const owner = await t.createTenant();
    const other = await t.createTenant();
    const created = await t
      .http()
      .post('/api/v1/api-keys')
      .set(owner.headers)
      .send({ name: 'ci', scopes: ['contacts:read'], allowedIps: ['127.0.0.1', '::1'] })
      .expect(201);
    const id = created.body.apiKey.id as string;

    await t.http().post(`/api/v1/api-keys/${id}/rotate`).set(other.headers).expect(404);
    const rotated = await t
      .http()
      .post(`/api/v1/api-keys/${id}/rotate`)
      .set(owner.headers)
      .expect(201);
    expect(rotated.body.secret).not.toBe(created.body.secret);
    expect(rotated.body.replacedApiKeyId).toBe(id);
    expect(rotated.body.apiKey).toEqual(
      expect.objectContaining({
        name: 'ci',
        scopes: ['contacts:read'],
        allowedIps: ['127.0.0.1', '::1'],
      }),
    );

    await t.http().get('/api/v1/contacts').set('x-api-key', created.body.secret).expect(401);
    await t.http().get('/api/v1/contacts').set('x-api-key', rotated.body.secret).expect(200);
    await t.http().post(`/api/v1/api-keys/${id}/rotate`).set(owner.headers).expect(404);
    await t
      .http()
      .patch(`/api/v1/api-keys/${id}`)
      .set(owner.headers)
      .send({ name: 'x' })
      .expect(404);

    const actions = await t.prisma.auditLog.findMany({
      where: { organizationId: owner.organizationId, resourceType: 'api_key' },
      select: { action: true },
    });
    expect(actions.map((a) => a.action)).toEqual(
      expect.arrayContaining(['api_key.created', 'api_key.rotated']),
    );
  });

  it('enforces the member seat limit of the free plan on invite and acceptance', async () => {
    const owner = await t.createTenant();
    const billing = t.app.get(BillingService);
    await billing.ensureSubscription(owner.organizationId);
    const free = await billing.requirePlan('free');
    await t.prisma.subscription.update({
      where: { organizationId: owner.organizationId },
      data: { planId: free.id, status: 'ACTIVE', trialEndsAt: null },
    });
    await billing.invalidate(owner.organizationId);

    const second = await register(t, 'seat-two@example.com');
    const third = await register(t, 'seat-three@example.com');
    const pending = await t
      .http()
      .post('/api/v1/members/invitations')
      .set(owner.headers)
      .send({ email: 'seat-three@example.com', role: 'read_only' })
      .expect(201);
    await inviteAndAccept(t, owner.headers, 'seat-two@example.com', second.accessToken);

    const blocked = await t
      .http()
      .post('/api/v1/members/invitations')
      .set(owner.headers)
      .send({ email: 'seat-four@example.com', role: 'read_only' })
      .expect(402);
    expect(blocked.body.error.code).toBe('PLAN_LIMIT_EXCEEDED');
    const accept = await t
      .http()
      .post('/api/v1/organizations/invitations/accept')
      .set(bearer(third.accessToken))
      .send({ token: pending.body.token })
      .expect(402);
    expect(accept.body.error.code).toBe('PLAN_LIMIT_EXCEEDED');
    const members = await t.prisma.organizationMember.count({
      where: { organizationId: owner.organizationId },
    });
    expect(members).toBe(2);
  });

  it('delivers verification, reset and invitation links by email', async () => {
    const queue = t.app.get<Queue>(getQueueToken(QUEUES.NOTIFICATIONS));
    const owner = await t.createTenant({ email: 'mailer-owner@example.com' });
    await t
      .http()
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'mailer-owner@example.com' })
      .expect(202);
    const invite = await t
      .http()
      .post('/api/v1/members/invitations')
      .set(owner.headers)
      .send({ email: 'invitee@example.com', role: 'read_only' })
      .expect(201);
    // EXPOSE_DEV_TOKENS defaults to true outside production, so the test environment sees raw tokens.
    expect(invite.body.token).toEqual(expect.any(String));
    const stored = await t.prisma.invitation.findUniqueOrThrow({
      where: { id: invite.body.invitation.id },
    });
    expect(stored.tokenHash).not.toBe(invite.body.token);

    const jobs = await queue.getJobs(['waiting', 'delayed', 'prioritized']);
    const emails = jobs
      .filter((j) => j.name === 'transactional-email')
      .map((j) => j.data as { to: string; templateKey: string; vars: Record<string, string> });
    const find = (to: string, templateKey: string) =>
      emails.find((e) => e.to === to && e.templateKey === templateKey);
    expect(find('mailer-owner@example.com', 'email_verification')?.vars.verifyUrl).toMatch(
      /^http:\/\/localhost:3001\/verify-email\?token=/,
    );
    expect(find('mailer-owner@example.com', 'password_reset')?.vars.resetUrl).toMatch(
      /^http:\/\/localhost:3001\/reset-password\?token=/,
    );
    expect(find('invitee@example.com', 'invitation')?.vars.acceptUrl).toBe(
      `http://localhost:3001/invitations/accept?token=${encodeURIComponent(invite.body.token)}`,
    );
  });

  it('resends verification emails with a per address limit', async () => {
    await register(t, 'verify-me@example.com');
    const resent = await t
      .http()
      .post('/api/v1/auth/verify-email/resend')
      .send({ email: 'verify-me@example.com' })
      .expect(202);
    expect(resent.body.emailVerificationToken).toBeDefined();
    await t
      .http()
      .post('/api/v1/auth/verify-email')
      .send({ token: resent.body.emailVerificationToken })
      .expect(204);
    const again = await t
      .http()
      .post('/api/v1/auth/verify-email/resend')
      .send({ email: 'verify-me@example.com' })
      .expect(202);
    expect(again.body).toEqual({ accepted: true });
    await t
      .http()
      .post('/api/v1/auth/verify-email/resend')
      .send({ email: 'verify-me@example.com' })
      .expect(202);
    const limited = await t
      .http()
      .post('/api/v1/auth/verify-email/resend')
      .send({ email: 'verify-me@example.com' })
      .expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });
});
