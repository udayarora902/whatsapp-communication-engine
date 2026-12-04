import { ConfigService } from '@nestjs/config';
import { UsageMeter } from '@prisma/client';
import { BillingService } from '../src/modules/billing/billing.service';
import { mergeBillingSettings } from '../src/modules/billing/org-settings';
import { SubscriptionLifecycleService } from '../src/modules/billing/subscription-lifecycle.service';
import { UsageService } from '../src/modules/billing/usage.service';
import { TestApp, TestTenant } from './utils/test-app';

const DAY = 86_400_000;

describe('Billing invoicing, dunning and webhooks (e2e)', () => {
  const t = new TestApp();
  let billing: BillingService;
  let lifecycle: SubscriptionLifecycleService;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    billing = t.app.get(BillingService);
    lifecycle = t.app.get(SubscriptionLifecycleService);
  });

  afterAll(async () => {
    await t.close();
  });

  const webhook = (body: Record<string, unknown>) =>
    t.http().post('/api/v1/billing/webhooks/mock').set('x-mock-signature', 'mock').send(body);

  async function paidPlan(owner: TestTenant, planKey: string) {
    const checkout = await t
      .http()
      .post('/api/v1/billing/checkout')
      .set(owner.headers)
      .send({ planKey, billingInterval: 'MONTHLY' })
      .expect(201);
    await webhook({ type: 'invoice.paid', data: { invoiceId: checkout.body.invoiceId } }).expect(
      200,
    );
    return checkout.body as { invoiceId: string; amountMinor: number };
  }

  const subscription = (organizationId: string) =>
    t.prisma.subscription.findUniqueOrThrow({
      where: { organizationId },
      include: { plan: true },
    });

  it('applies a replayed payment webhook only once', async () => {
    const owner = await t.createTenant();
    const checkout = await t
      .http()
      .post('/api/v1/billing/checkout')
      .set(owner.headers)
      .send({ planKey: 'growth', billingInterval: 'MONTHLY' })
      .expect(201);
    const event = {
      id: 'evt_replay_1',
      type: 'invoice.paid',
      data: { invoiceId: checkout.body.invoiceId },
    };
    const first = await webhook(event).expect(200);
    expect(first.body).toMatchObject({ applied: 1, duplicates: 0 });
    const second = await webhook(event).expect(200);
    expect(second.body).toMatchObject({ applied: 0, duplicates: 1 });
    expect(
      await t.prisma.processedWebhookEvent.count({
        where: { source: 'mock', externalEventId: 'evt_replay_1' },
      }),
    ).toBe(1);
    expect(
      await t.prisma.notification.count({
        where: { organizationId: owner.organizationId, type: 'billing.invoice_paid' },
      }),
    ).toBe(1);
  });

  it('expires a past due subscription after the grace period and tells the owner', async () => {
    const owner = await t.createTenant();
    await paidPlan(owner, 'starter');
    await webhook({
      id: 'evt_fail_1',
      type: 'invoice.payment_failed',
      data: { organizationId: owner.organizationId },
    }).expect(200);
    let sub = await subscription(owner.organizationId);
    expect(sub.status).toBe('PAST_DUE');
    expect(await lifecycle.expirePastDue(sub, new Date())).toBe(false);

    await mergeBillingSettings(t.prisma, owner.organizationId, {
      pastDueSince: new Date(Date.now() - 8 * DAY).toISOString(),
    });
    sub = await subscription(owner.organizationId);
    expect(await lifecycle.expirePastDue(sub, new Date())).toBe(true);
    expect((await subscription(owner.organizationId)).status).toBe('EXPIRED');
    const note = await t.prisma.notification.findFirstOrThrow({
      where: { organizationId: owner.organizationId, type: 'billing.subscription_expired' },
    });
    expect(note.userId).toBe(owner.userId);
    await expect(
      t.app.get(UsageService).assertWithinLimit(owner.organizationId, UsageMeter.MESSAGES_SENT, 1),
    ).rejects.toMatchObject({ code: 'SUBSCRIPTION_INACTIVE' });
  });

  it('expires an unpaid trial when trialEndBehavior is expire', async () => {
    const owner = await t.createTenant();
    await billing.ensureSubscription(owner.organizationId);
    // Patched on the prototype because the lifecycle service may hold its own ConfigService.
    const original = ConfigService.prototype.get;
    const spy = jest.spyOn(ConfigService.prototype, 'get').mockImplementation(function (
      this: ConfigService,
      key: string,
      ...rest: unknown[]
    ) {
      return key === 'billing.trialEndBehavior'
        ? 'expire'
        : (original as (...args: unknown[]) => unknown).call(this, key, ...rest);
    } as never);
    try {
      await lifecycle.expireTrial(await subscription(owner.organizationId), new Date());
    } finally {
      spy.mockRestore();
    }
    const sub = await subscription(owner.organizationId);
    expect(sub).toMatchObject({ status: 'EXPIRED', plan: { key: 'starter' } });
  });

  it('opens a prorated invoice on a mid period upgrade', async () => {
    const owner = await t.createTenant();
    await paidPlan(owner, 'starter');
    const now = Date.now();
    await t.prisma.subscription.update({
      where: { organizationId: owner.organizationId },
      data: {
        currentPeriodStart: new Date(now - 10 * DAY),
        currentPeriodEnd: new Date(now + 20 * DAY),
      },
    });
    await billing.invalidate(owner.organizationId);
    const res = await t
      .http()
      .post('/api/v1/billing/subscription/change')
      .set(owner.headers)
      .send({ planKey: 'growth', billingInterval: 'MONTHLY' })
      .expect(200);
    expect(res.body.applied).toBe('immediate');
    const invoice = res.body.invoice;
    expect(invoice.status).toBe('OPEN');
    // 19 whole unused days of a 30 day period of Starter (299900) are credited: floor(299900*19/30).
    expect(
      invoice.lineItems.map((l: { type: string; amountMinor: number }) => [l.type, l.amountMinor]),
    ).toEqual([
      ['plan_fee', 999900],
      ['proration_credit', -189936],
      ['tax', 72897],
      ['tax', 72897],
    ]);
    expect(invoice).toMatchObject({ subtotalMinor: 809964, taxMinor: 145794, totalMinor: 955758 });
  });

  it('splits GST by state, validates tax details and renders printable HTML', async () => {
    const local = await t.createTenant();
    const localCheckout = await t
      .http()
      .post('/api/v1/billing/checkout')
      .set(local.headers)
      .send({ planKey: 'growth', billingInterval: 'MONTHLY' })
      .expect(201);
    const localInvoice = await t
      .http()
      .get(`/api/v1/billing/invoices/${localCheckout.body.invoiceId}`)
      .set(local.headers)
      .expect(200);
    expect(localInvoice.body.lineItems.filter((l: { type: string }) => l.type === 'tax')).toEqual([
      expect.objectContaining({ taxCode: 'CGST', rateBasisPoints: 900, amountMinor: 89991 }),
      expect.objectContaining({ taxCode: 'SGST', rateBasisPoints: 900, amountMinor: 89991 }),
    ]);
    expect(localCheckout.body.amountMinor).toBe(1179882);

    const remote = await t.createTenant({ organizationName: 'Mumbai <Traders>' });
    await t
      .http()
      .put('/api/v1/billing/tax-details')
      .set(remote.headers)
      .send({ state: 'KA', gstin: '27ABCDE1234F1Z5' })
      .expect(422);
    const details = await t
      .http()
      .put('/api/v1/billing/tax-details')
      .set(remote.headers)
      .send({ state: 'MH', gstin: '27ABCDE1234F1Z5' })
      .expect(200);
    expect(details.body).toEqual({ state: 'MH', gstin: '27ABCDE1234F1Z5', platformState: 'KA' });
    const checkout = await t
      .http()
      .post('/api/v1/billing/checkout')
      .set(remote.headers)
      .send({ planKey: 'growth', billingInterval: 'MONTHLY' })
      .expect(201);
    const invoice = await t.prisma.invoice.findUniqueOrThrow({
      where: { id: checkout.body.invoiceId },
    });
    expect(invoice).toMatchObject({ subtotalMinor: 999900, taxMinor: 179982, totalMinor: 1179882 });
    expect(JSON.stringify(invoice.lineItems)).toContain('"taxCode":"IGST"');

    const html = await t
      .http()
      .get(`/api/v1/billing/invoices/${invoice.id}/html`)
      .set(remote.headers)
      .expect(200);
    expect(html.headers['content-type']).toMatch(/^text\/html/);
    expect(html.text).toContain('IGST @ 18%');
    expect(html.text).toContain('27ABCDE1234F1Z5');
    expect(html.text).toContain('Mumbai &lt;Traders&gt;');
    expect(html.text).toContain('INR 11,798.82');
    await t
      .http()
      .get(`/api/v1/billing/invoices/${invoice.id}/html`)
      .set(local.headers)
      .expect(404);
  });
});
