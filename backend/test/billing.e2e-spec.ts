import { UsageMeter } from '@prisma/client';
import { UsageService } from '../src/modules/billing/usage.service';
import { TestApp, TestTenant } from './utils/test-app';

async function addMember(t: TestApp, owner: TestTenant, email: string, role: string) {
  const invite = await t
    .http()
    .post('/api/v1/members/invitations')
    .set(owner.headers)
    .send({ email, role })
    .expect(201);
  const reg = await t
    .http()
    .post('/api/v1/auth/register')
    .send({ email, password: 'super-secret-password-1', fullName: 'Member' })
    .expect(201);
  const authorization = `Bearer ${reg.body.tokens.accessToken}`;
  await t
    .http()
    .post('/api/v1/organizations/invitations/accept')
    .set('authorization', authorization)
    .send({ token: invite.body.token })
    .expect(200);
  return { authorization, 'x-organization-id': owner.organizationId };
}

describe('Billing (e2e)', () => {
  const t = new TestApp();
  let usage: UsageService;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    usage = t.app.get(UsageService);
  });

  afterAll(async () => {
    await t.close();
  });

  it('lists plans and lazily creates a starter trial', async () => {
    const owner = await t.createTenant();
    const plans = await t.http().get('/api/v1/billing/plans').set(owner.headers).expect(200);
    expect(plans.body.map((p: { key: string }) => p.key)).toEqual([
      'free',
      'starter',
      'growth',
      'enterprise',
    ]);
    const sub = await t.http().get('/api/v1/billing/subscription').set(owner.headers).expect(200);
    expect(sub.body.status).toBe('TRIALING');
    expect(sub.body.plan.key).toBe('starter');
    expect(sub.body.limits.messagesPerMonth).toBe(20000);
    expect(new Date(sub.body.trialEndsAt).getTime()).toBeGreaterThan(Date.now() + 13 * 86400000);
  });

  it('records usage idempotently and summarizes it', async () => {
    const owner = await t.createTenant();
    await usage.record({
      organizationId: owner.organizationId,
      meter: UsageMeter.MESSAGES_SENT,
      quantity: 5,
      idempotencyKey: 'k1',
    });
    await usage.record({
      organizationId: owner.organizationId,
      meter: UsageMeter.MESSAGES_SENT,
      quantity: 5,
      idempotencyKey: 'k1',
    });
    await usage.record({
      organizationId: owner.organizationId,
      meter: UsageMeter.AI_RUNS,
      quantity: 2,
    });
    const res = await t.http().get('/api/v1/billing/usage').set(owner.headers).expect(200);
    expect(res.body.meters.MESSAGES_SENT).toMatchObject({
      total: 5,
      limit: 20000,
      percentage: 0.03,
    });
    expect(res.body.meters.AI_RUNS.total).toBe(2);
    const history = await t
      .http()
      .get('/api/v1/billing/usage/history?months=3')
      .set(owner.headers)
      .expect(200);
    expect(history.body).toHaveLength(3);
    expect(history.body[0].meters.MESSAGES_SENT).toBe(5);
    await t.http().get('/api/v1/billing/usage?period=2026-13').set(owner.headers).expect(400);
  });

  it('enforces the free plan message limit with 402 and notifies at thresholds', async () => {
    const owner = await t.createTenant();
    const change = await t
      .http()
      .post('/api/v1/billing/subscription/change')
      .set(owner.headers)
      .send({ planKey: 'free', billingInterval: 'MONTHLY' })
      .expect(200);
    expect(change.body.applied).toBe('immediate');
    expect(change.body.subscription.plan.key).toBe('free');
    await usage.assertWithinLimit(owner.organizationId, UsageMeter.MESSAGES_SENT, 1000);
    await usage.record({
      organizationId: owner.organizationId,
      meter: UsageMeter.MESSAGES_SENT,
      quantity: 850,
    });
    await usage.record({
      organizationId: owner.organizationId,
      meter: UsageMeter.MESSAGES_SENT,
      quantity: 150,
    });
    await expect(
      usage.assertWithinLimit(owner.organizationId, UsageMeter.MESSAGES_SENT, 1),
    ).rejects.toMatchObject({
      code: 'USAGE_LIMIT_EXCEEDED',
      status: 402,
    });
    await usage.assertWithinLimit(owner.organizationId, UsageMeter.AI_INPUT_TOKENS, 1_000_000);
    const notes = await t
      .http()
      .get('/api/v1/notifications?type=billing.usage_threshold')
      .set(owner.headers)
      .expect(200);
    expect(
      notes.body.items.map((n: { data: { threshold: number } }) => n.data.threshold).sort(),
    ).toEqual([100, 80]);
  });

  it('cancels at period end, resumes, cancels immediately and blocks usage', async () => {
    const owner = await t.createTenant();
    await t
      .http()
      .post('/api/v1/billing/subscription/change')
      .set(owner.headers)
      .send({ planKey: 'free', billingInterval: 'MONTHLY' })
      .expect(200);
    const atEnd = await t
      .http()
      .post('/api/v1/billing/subscription/cancel')
      .set(owner.headers)
      .send({ atPeriodEnd: true })
      .expect(200);
    expect(atEnd.body.cancelAtPeriodEnd).toBe(true);
    const resumed = await t
      .http()
      .post('/api/v1/billing/subscription/resume')
      .set(owner.headers)
      .expect(200);
    expect(resumed.body.cancelAtPeriodEnd).toBe(false);
    const now = await t
      .http()
      .post('/api/v1/billing/subscription/cancel')
      .set(owner.headers)
      .send({ atPeriodEnd: false })
      .expect(200);
    expect(now.body.status).toBe('CANCELLED');
    await expect(
      usage.assertWithinLimit(owner.organizationId, UsageMeter.MESSAGES_SENT, 1),
    ).rejects.toMatchObject({
      code: 'SUBSCRIPTION_INACTIVE',
    });
    const back = await t
      .http()
      .post('/api/v1/billing/subscription/resume')
      .set(owner.headers)
      .expect(200);
    expect(back.body.status).toBe('ACTIVE');
  });

  it('runs a mock checkout and applies the paid webhook', async () => {
    const owner = await t.createTenant();
    const checkout = await t
      .http()
      .post('/api/v1/billing/checkout')
      .set(owner.headers)
      .send({ planKey: 'growth', billingInterval: 'MONTHLY' })
      .expect(201);
    expect(checkout.body.provider).toBe('mock');
    expect(checkout.body.url).toMatch(/^https:\/\/checkout\.mock\.local\//);
    const invoice = await t
      .http()
      .get(`/api/v1/billing/invoices/${checkout.body.invoiceId}`)
      .set(owner.headers)
      .expect(200);
    expect(invoice.body.status).toBe('OPEN');
    expect(invoice.body.number).toMatch(/^QR-\d{4}-\d{6}$/);

    await t
      .http()
      .post('/api/v1/billing/webhooks/mock')
      .set('x-mock-signature', 'wrong')
      .send({ type: 'invoice.paid', data: { invoiceId: checkout.body.invoiceId } })
      .expect(401);
    const hook = await t
      .http()
      .post('/api/v1/billing/webhooks/mock')
      .set('x-mock-signature', 'mock')
      .send({ type: 'invoice.paid', data: { invoiceId: checkout.body.invoiceId } })
      .expect(200);
    expect(hook.body.applied).toBe(1);

    const paid = await t
      .http()
      .get(`/api/v1/billing/invoices/${checkout.body.invoiceId}`)
      .set(owner.headers)
      .expect(200);
    expect(paid.body.status).toBe('PAID');
    const sub = await t.http().get('/api/v1/billing/subscription').set(owner.headers).expect(200);
    expect(sub.body).toMatchObject({
      status: 'ACTIVE',
      plan: { key: 'growth' },
      paymentProvider: 'mock',
    });
    const list = await t.http().get('/api/v1/billing/invoices').set(owner.headers).expect(200);
    expect(list.body.total).toBe(1);

    await t
      .http()
      .post('/api/v1/billing/webhooks/mock')
      .set('x-mock-signature', 'mock')
      .send({ type: 'invoice.payment_failed', data: { organizationId: owner.organizationId } })
      .expect(200);
    const pastDue = await t
      .http()
      .get('/api/v1/billing/subscription')
      .set(owner.headers)
      .expect(200);
    expect(pastDue.body.status).toBe('PAST_DUE');
  });

  it('schedules downgrades of an active paid plan in organization settings', async () => {
    const owner = await t.createTenant();
    const checkout = await t
      .http()
      .post('/api/v1/billing/checkout')
      .set(owner.headers)
      .send({ planKey: 'growth', billingInterval: 'MONTHLY' })
      .expect(201);
    await t
      .http()
      .post('/api/v1/billing/webhooks/mock')
      .set('x-mock-signature', 'mock')
      .send({ type: 'invoice.paid', data: { invoiceId: checkout.body.invoiceId } })
      .expect(200);
    const res = await t
      .http()
      .post('/api/v1/billing/subscription/change')
      .set(owner.headers)
      .send({ planKey: 'starter', billingInterval: 'MONTHLY' })
      .expect(200);
    expect(res.body.applied).toBe('scheduled');
    expect(res.body.subscription.plan.key).toBe('growth');
    expect(res.body.subscription.pendingChange.planKey).toBe('starter');
  });

  it('forbids support agents and API keys on billing routes', async () => {
    const owner = await t.createTenant();
    const agent = await addMember(t, owner, `agent-${Date.now()}@example.com`, 'support_agent');
    await t.http().get('/api/v1/billing/subscription').set(agent).expect(403);
    await t
      .http()
      .post('/api/v1/billing/subscription/cancel')
      .set(agent)
      .send({ atPeriodEnd: true })
      .expect(403);
    const key = await t
      .http()
      .post('/api/v1/api-keys')
      .set(owner.headers)
      .send({ name: 'k', scopes: ['analytics:read'] })
      .expect(201);
    await t
      .http()
      .get('/api/v1/billing/subscription')
      .set('x-api-key', key.body.secret)
      .expect(403);
  });
});
