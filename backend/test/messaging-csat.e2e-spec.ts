import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUES } from '../src/infra/queue/queue-names';
import { WebhookDispatchService } from '../src/modules/messaging/webhook-dispatch.service';
import { apiClient, ApiClient } from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

// Contract with the inbox CSAT feature: interactive replies whose id starts with csat: attach to
// the latest conversation without reopening it.
describe('Messaging CSAT reopen exemption (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  let as: ApiClient;
  let channelId: string;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    tenant = await t.createTenant();
    as = apiClient(t, tenant.headers);
    const channel = await as.post('/channels/mock', { name: 'Mock' });
    channelId = channel.id as string;
  });

  afterAll(async () => {
    await t.close();
  });

  async function deliverInbound(body: Record<string, unknown>) {
    const res = await as.post(`/webhooks/whatsapp/mock/${channelId}`, body, 202);
    const queue = t.app.get<Queue>(getQueueToken(QUEUES.WEBHOOK_INBOUND));
    const job = await queue.getJob(res.jobId as string);
    await t.app.get(WebhookDispatchService, { strict: false }).dispatch(job!.data);
  }

  it('keeps resolved conversations closed for csat replies', async () => {
    await deliverInbound({ from: '+919855500000', text: 'Thanks' });
    const conversation = await t.prisma.conversation.findFirstOrThrow({
      where: { organizationId: tenant.organizationId, contact: { phoneE164: '+919855500000' } },
    });
    await t.prisma.conversation.update({
      where: { id: conversation.id },
      data: { status: 'RESOLVED', resolvedAt: new Date(), unreadCount: 0 },
    });
    await deliverInbound({
      from: '+919855500000',
      type: 'interactive',
      interactive: {
        type: 'button_reply',
        button_reply: { id: `csat:${conversation.id}:5`, title: 'Great' },
      },
    });
    const rated = await t.prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
    expect(rated).toMatchObject({ status: 'RESOLVED', unreadCount: 0 });
    expect(await t.prisma.message.count({ where: { conversationId: conversation.id } })).toBe(2);
    await deliverInbound({ from: '+919855500000', text: 'One more question' });
    const reopened = await t.prisma.conversation.findUniqueOrThrow({
      where: { id: conversation.id },
    });
    expect(reopened.status).toBe('OPEN');
  });
});
