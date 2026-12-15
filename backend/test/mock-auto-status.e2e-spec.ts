import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUES } from '../src/infra/queue/queue-names';
import { OutboundSendHandler } from '../src/modules/messaging/outbound-send.handler';
import { WebhookDispatchService } from '../src/modules/messaging/webhook-dispatch.service';
import { WebhookInboundJobData } from '../src/modules/messaging/webhook-jobs';
import { apiClient, ApiClient } from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

describe('Mock channel automatic statuses (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  let as: ApiClient;
  let channelId: string;
  let inboundQueue: Queue<WebhookInboundJobData>;
  const previous = process.env.MOCK_AUTO_STATUS;

  beforeAll(async () => {
    process.env.MOCK_AUTO_STATUS = 'true';
    await t.init();
    await t.resetDatabase();
    tenant = await t.createTenant();
    as = apiClient(t, tenant.headers);
    inboundQueue = t.app.get<Queue<WebhookInboundJobData>>(getQueueToken(QUEUES.WEBHOOK_INBOUND));
    await inboundQueue.obliterate({ force: true });
    const channel = await as.post('/channels/mock', {
      name: 'Mock',
      settings: { ignoreServiceWindow: true },
    });
    channelId = channel.id as string;
  });

  afterAll(async () => {
    process.env.MOCK_AUTO_STATUS = previous;
    await t.close();
  });

  it('an accepted message reports delivered and then read through the webhook pipeline', async () => {
    const contact = await t.prisma.contact.create({
      data: {
        organizationId: tenant.organizationId,
        phoneE164: '+919800000123',
        optInStatus: 'OPTED_IN',
      },
    });
    const res = await as.post('/messages', {
      channelId,
      contactId: contact.id,
      type: 'TEXT',
      text: 'Hi',
    });
    const handler = t.app.get(OutboundSendHandler, { strict: false });
    await handler.handle({
      data: { messageId: res.id as string, organizationId: tenant.organizationId },
    });
    const sent = await t.prisma.message.findUniqueOrThrow({ where: { id: res.id as string } });
    expect(sent.status).toBe('ACCEPTED');

    const delayed = (await inboundQueue.getDelayed()).filter(
      (job) => job.data.channelId === channelId,
    );
    expect(delayed.map((job) => job.opts.delay).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([
      1500, 4000,
    ]);
    const ordered = delayed.sort((a, b) => (a.opts.delay ?? 0) - (b.opts.delay ?? 0));
    const dispatcher = t.app.get(WebhookDispatchService, { strict: false });

    await dispatcher.dispatch(ordered[0].data);
    const delivered = await t.prisma.message.findUniqueOrThrow({ where: { id: sent.id } });
    expect(delivered.status).toBe('DELIVERED');
    expect(delivered.deliveredAt).not.toBeNull();

    await dispatcher.dispatch(ordered[1].data);
    const read = await t.prisma.message.findUniqueOrThrow({ where: { id: sent.id } });
    expect(read.status).toBe('READ');
    expect(read.readAt).not.toBeNull();
  });

  it('does not schedule statuses for a send that fails', async () => {
    const before = (await inboundQueue.getDelayed()).length;
    const contact = await t.prisma.contact.create({
      data: {
        organizationId: tenant.organizationId,
        phoneE164: '+919800000124',
        optInStatus: 'OPTED_IN',
      },
    });
    const res = await as.post('/messages', {
      channelId,
      contactId: contact.id,
      type: 'TEXT',
      text: '__fail__:131047 hello',
    });
    const handler = t.app.get(OutboundSendHandler, { strict: false });
    await expect(
      handler.handle({
        data: { messageId: res.id as string, organizationId: tenant.organizationId },
      }),
    ).rejects.toThrow();
    expect((await inboundQueue.getDelayed()).length).toBe(before);
  });
});
