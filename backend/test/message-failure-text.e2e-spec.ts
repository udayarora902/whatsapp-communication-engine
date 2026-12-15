import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUES } from '../src/infra/queue/queue-names';
import { OutboundSendHandler } from '../src/modules/messaging/outbound-send.handler';
import { WebhookDispatchService } from '../src/modules/messaging/webhook-dispatch.service';
import { WebhookInboundJobData } from '../src/modules/messaging/webhook-jobs';
import { apiClient, ApiClient } from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

// Agents need the provider's reason when WhatsApp rejects a message, not only our error code.
describe('Failed message text (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  let as: ApiClient;
  let channelId: string;
  let inboundQueue: Queue<WebhookInboundJobData>;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    tenant = await t.createTenant();
    as = apiClient(t, tenant.headers);
    inboundQueue = t.app.get<Queue<WebhookInboundJobData>>(getQueueToken(QUEUES.WEBHOOK_INBOUND));
    const channel = await as.post('/channels/mock', {
      name: 'Mock',
      settings: { ignoreServiceWindow: true },
    });
    channelId = channel.id as string;
  });

  afterAll(async () => {
    await t.close();
  });

  it('returns the provider error text in the conversation timeline', async () => {
    const contact = await t.prisma.contact.create({
      data: {
        organizationId: tenant.organizationId,
        phoneE164: '+919800000555',
        optInStatus: 'OPTED_IN',
      },
    });
    const res = await as.post('/messages', {
      channelId,
      contactId: contact.id,
      type: 'TEXT',
      text: 'Order update',
    });
    await t.app.get(OutboundSendHandler, { strict: false }).handle({
      data: { messageId: res.id as string, organizationId: tenant.organizationId },
    });
    const sent = await t.prisma.message.findUniqueOrThrow({ where: { id: res.id as string } });

    const reason = 'Recipient phone number not in allowed list';
    const status = await as.post(
      `/webhooks/whatsapp/mock/${channelId}/status`,
      {
        providerMessageId: sent.providerMessageId,
        status: 'failed',
        errorCode: 131030,
        errorMessage: reason,
      },
      202,
    );
    const job = await inboundQueue.getJob(status.jobId as string);
    await t.app.get(WebhookDispatchService, { strict: false }).dispatch(job!.data);

    const page = await as.get(`/conversations/${sent.conversationId}/messages`);
    const failed = (page.items as Array<Record<string, unknown>>).find((m) => m.id === sent.id);
    expect(failed).toMatchObject({ status: 'FAILED', errorMessage: reason });
    expect(failed?.errorCode).toEqual(expect.any(String));

    const list = await as.get('/conversations');
    const summary = (
      list.items as Array<{ id: string; lastMessage: Record<string, unknown> }>
    ).find((c) => c.id === sent.conversationId);
    expect(summary?.lastMessage).toMatchObject({ id: sent.id, errorMessage: reason });
  });
});
