import { getQueueToken } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { DomainEventPublisher } from '../src/common/events/domain-event.publisher';
import { EVENTS } from '../src/common/events/event-names';
import { QUEUES } from '../src/infra/queue/queue-names';
import { WebhookDispatchService } from '../src/modules/messaging/webhook-dispatch.service';
import { apiClient, ApiClient } from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

const DAY = 86_400_000;
const PHONE = '+919877700000';

describe('Ad to order attribution (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  let other: TestTenant;
  let as: ApiClient;
  let channelId: string;
  const conversions: Array<Record<string, unknown>> = [];

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    tenant = await t.createTenant();
    other = await t.createTenant();
    as = apiClient(t, tenant.headers);
    channelId = ((await as.post('/channels/mock', { name: 'Mock' })) as { id: string }).id;
    t.app
      .get(EventEmitter2)
      .on(EVENTS.AD_CONVERSION, (e: { payload: Record<string, unknown> }) =>
        conversions.push(e.payload),
      );
  });

  afterAll(async () => {
    await t.close();
  });

  async function deliverInbound(sourceId: string) {
    const res = await as.post(
      `/webhooks/whatsapp/mock/${channelId}`,
      {
        from: PHONE,
        text: 'Saw your ad',
        referral: { source_id: sourceId, source_type: 'ad', headline: `Ad ${sourceId}` },
      },
      202,
    );
    const queue = t.app.get<Queue>(getQueueToken(QUEUES.WEBHOOK_INBOUND));
    const job = await queue.getJob(res.jobId as string);
    await t.app.get(WebhookDispatchService, { strict: false }).dispatch(job!.data);
  }

  const order = (organizationId: string, orderId: string, contactId: string, amount = '999.00') =>
    t.app.get(DomainEventPublisher).publishAsync(EVENTS.ORDER_CREATED, organizationId, {
      contactId,
      orderId,
      amount,
      currency: 'inr',
      integrationId: 'shopify-1',
    });

  const referralAt = (id: string, at: Date) =>
    t.prisma.$executeRaw(Prisma.sql`
      UPDATE "conversations"
      SET "referral" = jsonb_set("referral"::jsonb, '{receivedAt}', to_jsonb(${at.toISOString()}::text))
      WHERE "id" = ${id}::uuid`);

  it('credits the most recent ad conversation inside the window, once per order', async () => {
    await deliverInbound('ad-new');
    const first = await t.prisma.conversation.findFirstOrThrow({
      where: { organizationId: tenant.organizationId, referralSourceId: 'ad-new' },
    });
    // An older conversation of the same contact that started from a different ad.
    const older = await t.prisma.conversation.create({
      data: {
        organizationId: tenant.organizationId,
        channelId,
        contactId: first.contactId,
        status: 'RESOLVED',
        referralSourceId: 'ad-old',
        referral: { sourceId: 'ad-old', receivedAt: new Date(Date.now() - 2 * DAY).toISOString() },
      },
    });

    await order(tenant.organizationId, 'order-1', first.contactId, '1499.50');
    expect(conversions).toEqual([
      {
        sourceId: 'ad-new',
        conversationId: first.id,
        contactId: first.contactId,
        orderId: 'order-1',
        revenueMinor: 149950,
        currency: 'INR',
      },
    ]);
    // A redelivered order event is not counted twice.
    await order(tenant.organizationId, 'order-1', first.contactId, '1499.50');
    expect(conversions).toHaveLength(1);

    // Once the newest referral falls outside the default seven day window the older ad wins.
    await referralAt(first.id, new Date(Date.now() - 10 * DAY));
    await order(tenant.organizationId, 'order-2', first.contactId, '200');
    expect(conversions[1]).toMatchObject({ sourceId: 'ad-old', conversationId: older.id });

    // A shorter window configured by the organization excludes the two day old referral too.
    await t.prisma.organization.update({
      where: { id: tenant.organizationId },
      data: { settings: { attribution: { adWindowDays: 1 } } },
    });
    await order(tenant.organizationId, 'order-3', first.contactId);
    expect(conversions).toHaveLength(2);

    // An order from another tenant for the same contact id is never credited here.
    await order(other.organizationId, 'order-4', first.contactId);
    expect(conversions).toHaveLength(2);
    expect(await t.prisma.adConversion.count()).toBe(2);
  });

  it('reports conversions and revenue per ad source in the referral summary', async () => {
    const from = new Date(Date.now() - 30 * DAY).toISOString();
    const summary = (await as.get(`/messages/ad-referrals/summary?from=${from}`)) as {
      sources: Array<Record<string, unknown>>;
    };
    const bySource = Object.fromEntries(summary.sources.map((s) => [s.sourceId, s]));
    expect(bySource['ad-old']).toMatchObject({
      conversations: 1,
      conversions: 1,
      revenue: [{ currency: 'INR', revenueMinor: 20000 }],
    });
    expect(bySource['ad-new']).toMatchObject({
      conversations: 1,
      conversions: 1,
      revenue: [{ currency: 'INR', revenueMinor: 149950 }],
    });
    const foreign = await apiClient(t, other.headers).get('/messages/ad-referrals/summary');
    expect(foreign.sources).toEqual([]);
  });

  it('lists ad.conversion in the public webhook event catalog', async () => {
    const catalog = (await as.get('/developer/events')) as { events: Array<{ type: string }> };
    expect(catalog.events.map((e) => e.type)).toContain('ad.conversion');
  });
});
