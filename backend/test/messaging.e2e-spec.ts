import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { createHmac } from 'node:crypto';
import { QUEUES } from '../src/infra/queue/queue-names';
import { MockProvider } from '../src/modules/channels/providers/mock/mock.provider';
import { MediaDownloadHandler } from '../src/modules/messaging/media-download.handler';
import { OutboundSendHandler } from '../src/modules/messaging/outbound-send.handler';
import { WebhookDispatchService } from '../src/modules/messaging/webhook-dispatch.service';
import { apiClient, ApiClient, moveToPlan, recordUsage } from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

describe('Messaging (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  let as: ApiClient;
  let channelId: string;
  let sendQueue: Queue;
  let inboundQueue: Queue;
  let mediaQueue: Queue;
  const dispatcher = () => t.app.get(WebhookDispatchService, { strict: false });
  const mock = () => t.app.get(MockProvider, { strict: false });

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    tenant = await t.createTenant();
    as = apiClient(t, tenant.headers);
    sendQueue = t.app.get<Queue>(getQueueToken(QUEUES.MESSAGE_SEND));
    inboundQueue = t.app.get<Queue>(getQueueToken(QUEUES.WEBHOOK_INBOUND));
    mediaQueue = t.app.get<Queue>(getQueueToken(QUEUES.MEDIA_DOWNLOAD));
    const channel = await as.post('/channels/mock', {
      name: 'Mock',
      settings: { ignoreServiceWindow: true },
    });
    channelId = channel.id as string;
    expect(channel.status).toBe('CONNECTED');
    expect(JSON.stringify(channel)).not.toMatch(/ciphertext|accessToken/);
  });

  afterAll(async () => {
    await t.close();
  });

  const createContact = (phoneE164: string, optInStatus: 'OPTED_IN' | 'OPTED_OUT' = 'OPTED_IN') =>
    t.prisma.contact.create({
      data: { organizationId: tenant.organizationId, phoneE164, optInStatus },
    });

  async function deliverInbound(body: Record<string, unknown>) {
    const res = await as.post(`/webhooks/whatsapp/mock/${channelId}`, body, 202);
    const job = await inboundQueue.getJob(res.jobId as string);
    return { job: job!, summary: await dispatcher().dispatch(job!.data) };
  }

  it('queues a text message and the processor sends it through the mock provider', async () => {
    const contact = await createContact('+919811111111');
    const res = await as.post('/messages', {
      channelId,
      contactId: contact.id,
      type: 'TEXT',
      text: 'Hello there',
    });
    const row = await t.prisma.message.findUniqueOrThrow({ where: { id: res.id as string } });
    expect(row.status).toBe('QUEUED');
    const job = await sendQueue.getJob(row.id);
    expect(job?.data).toEqual({ messageId: row.id, organizationId: tenant.organizationId });

    const handler = t.app.get(OutboundSendHandler, { strict: false });
    await handler.handle({ data: job!.data, attemptsMade: 0, opts: { attempts: 5 } });
    const sent = await t.prisma.message.findUniqueOrThrow({
      where: { id: row.id },
      include: { events: true },
    });
    expect(sent.status).toBe('ACCEPTED');
    expect(sent.providerMessageId).toMatch(/^wamid\.mock\./);
    expect(sent.events.map((e) => e.status)).toContain('ACCEPTED');
    expect(mock().sent.some((s) => s.providerMessageId === sent.providerMessageId)).toBe(true);

    // Re-running the job is a no-op once the message has left QUEUED.
    await handler.handle({ data: job!.data, attemptsMade: 0, opts: { attempts: 5 } });
    expect(mock().sent.filter((s) => s.providerMessageId === sent.providerMessageId)).toHaveLength(
      1,
    );

    const status = await as.post(
      `/webhooks/whatsapp/mock/${channelId}/status`,
      { providerMessageId: sent.providerMessageId, status: 'delivered' },
      202,
    );
    const statusJob = await inboundQueue.getJob(status.jobId as string);
    await dispatcher().dispatch(statusJob!.data);
    const delivered = await t.prisma.message.findUniqueOrThrow({ where: { id: row.id } });
    expect(delivered.status).toBe('DELIVERED');
    expect(delivered.deliveredAt).not.toBeNull();
  });

  it('replays the same message for a repeated idempotency key', async () => {
    const contact = await createContact('+919822222222');
    const body = {
      channelId,
      contactId: contact.id,
      type: 'TEXT',
      text: 'once',
      idempotencyKey: 'order-42',
    };
    const first = await as.post('/messages', body);
    expect((await as.post('/messages', body)).id).toBe(first.id);
    const withHeader = apiClient(t, { ...tenant.headers, 'idempotency-key': 'hdr-1' });
    const headerBody = { channelId, contactId: contact.id, type: 'TEXT', text: 'hdr' };
    const headerFirst = await withHeader.post('/messages', headerBody);
    expect((await withHeader.post('/messages', headerBody)).id).toBe(headerFirst.id);
    expect(await t.prisma.message.count({ where: { contactId: contact.id } })).toBe(2);
  });

  it('rejects opted out contacts', async () => {
    const contact = await createContact('+919833333333', 'OPTED_OUT');
    const res = await as.post(
      '/messages',
      { channelId, contactId: contact.id, type: 'TEXT', text: 'promo' },
      422,
    );
    expect((res.error as { code: string }).code).toBe('CONTACT_OPTED_OUT');
  });

  it('rejects free form messages outside the service window', async () => {
    const strict = await as.post('/channels/mock', { name: 'Strict' });
    const contact = await createContact('+919844444444');
    const res = await as.post(
      '/messages',
      { channelId: strict.id, contactId: contact.id, type: 'TEXT', text: 'late reply' },
      422,
    );
    expect((res.error as { code: string }).code).toBe('SERVICE_WINDOW_CLOSED');
  });

  it('turns a mock inbound webhook into a contact, conversation and message', async () => {
    const { job, summary } = await deliverInbound({
      from: '+919855555555',
      text: 'Where is my order?',
      profileName: 'Asha',
    });
    expect(summary.messages).toBe(1);
    // Provider retries of the same message are deduplicated by the unique constraint.
    expect((await dispatcher().dispatch(job.data)).messages).toBe(0);

    const contact = await t.prisma.contact.findFirstOrThrow({
      where: { organizationId: tenant.organizationId, phoneE164: '+919855555555' },
    });
    const conversation = await t.prisma.conversation.findFirstOrThrow({
      where: { contactId: contact.id },
    });
    expect(conversation).toMatchObject({ status: 'OPEN', unreadCount: 1 });
    expect(conversation.lastInboundAt).not.toBeNull();
    const message = await t.prisma.message.findFirstOrThrow({
      where: { conversationId: conversation.id },
    });
    expect(message).toMatchObject({
      direction: 'INBOUND',
      status: 'RECEIVED',
      body: 'Where is my order?',
    });
    expect((await as.get(`/messages?conversationId=${conversation.id}`)).items).toHaveLength(1);
  });

  it('persists inbound media first and stores the binary from the media download job', async () => {
    mock().media.set('media-ok', { buffer: Buffer.from('jpeg-bytes'), mimeType: 'image/jpeg' });
    mock().media.set('media-exe', {
      buffer: Buffer.from('MZ'),
      mimeType: 'application/x-msdownload',
    });
    await deliverInbound({
      from: '+919866666666',
      type: 'image',
      mediaId: 'media-ok',
      mimeType: 'image/jpeg',
    });
    await deliverInbound({
      from: '+919866666666',
      type: 'image',
      mediaId: 'media-exe',
      mimeType: 'application/x-msdownload',
    });
    const rows = await t.prisma.message.findMany({
      where: { organizationId: tenant.organizationId, type: 'IMAGE' },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => (r.payload as { mediaStatus: string }).mediaStatus)).toEqual([
      'pending',
      'pending',
    ]);
    expect(rows[0].mediaKey).toBeNull();
    const handler = t.app.get(MediaDownloadHandler, { strict: false });
    const outcomes = [];
    for (const row of rows) {
      const job = await mediaQueue.getJob(`media:${row.id}:download`);
      expect(job?.data).toEqual({ messageId: row.id, organizationId: tenant.organizationId });
      expect(job?.opts.attempts).toBe(5);
      outcomes.push(await handler.handle({ data: job!.data, attemptsMade: 0, opts: job!.opts }));
    }
    expect(outcomes).toEqual(['stored', 'rejected']);
    const [stored, rejected] = await Promise.all(
      rows.map((r) => t.prisma.message.findUniqueOrThrow({ where: { id: r.id } })),
    );
    expect(stored.mediaKey).toMatch(new RegExp(`^${tenant.organizationId}/inbound-media/`));
    expect(stored.payload).toMatchObject({ mediaStatus: 'stored', mediaSize: 10 });
    expect(rejected.mediaKey).toBeNull();
    expect(rejected.payload).toMatchObject({
      mediaStatus: 'rejected',
      mediaError: { reason: 'mime_not_allowed' },
    });
    // Re-running a completed job is a no-op.
    expect(
      await handler.handle({
        data: { messageId: stored.id, organizationId: tenant.organizationId },
      }),
    ).toBe('skipped');
  });

  it('searches message bodies with full text, type filters and cursor pagination', async () => {
    for (const text of ['refund for order 77', 'Refund status please', 'hello there']) {
      await deliverInbound({ from: '+919877777777', text });
    }
    const hits = await as.get('/messages?q=refund&limit=1');
    expect(hits.items).toHaveLength(1);
    expect(hits.hasMore).toBe(true);
    const next = await as.get(`/messages?q=refund&limit=1&cursor=${hits.nextCursor}`);
    const bodies = [
      ...(hits.items as Array<{ body: string }>),
      ...(next.items as Array<{ body: string }>),
    ].map((m) => m.body);
    expect(bodies.sort()).toEqual(['Refund status please', 'refund for order 77']);
    expect(next.hasMore).toBe(false);
    expect((await as.get('/messages?q=refund&type=IMAGE')).items).toHaveLength(0);
    expect((await as.get('/messages?type=IMAGE')).items).toHaveLength(2);
    const other = await t.createTenant();
    expect((await apiClient(t, other.headers).get('/messages?q=refund')).items).toHaveLength(0);
  });

  it('blocks sends once a free plan organization is over its monthly allowance', async () => {
    const org = await t.createTenant();
    const client = apiClient(t, org.headers);
    const channel = await t.createMockChannel(org.organizationId);
    await t.prisma.channel.update({
      where: { id: channel.id },
      data: { settings: { ignoreServiceWindow: true } },
    });
    await moveToPlan(t, org.organizationId, 'free');
    const contact = await t.prisma.contact.create({
      data: { organizationId: org.organizationId, phoneE164: '+919888888888' },
    });
    const body = { channelId: channel.id, contactId: contact.id, type: 'TEXT', text: 'hi' };
    await client.post('/messages', body);
    await recordUsage(t, org.organizationId, 'MESSAGES_SENT', 1000);
    const before = await t.prisma.message.count({ where: { organizationId: org.organizationId } });
    const blocked = await client.post('/messages', body, 402);
    expect(blocked.error).toMatchObject({
      code: 'USAGE_LIMIT_EXCEEDED',
      details: { meter: 'MESSAGES_SENT', limit: 1000 },
    });
    expect(await t.prisma.message.count({ where: { organizationId: org.organizationId } })).toBe(
      before,
    );
  });

  it('verifies the Meta webhook handshake and signatures', async () => {
    const verify = (token: string, challenge: string) =>
      t.http().get('/api/v1/webhooks/whatsapp/meta').query({
        'hub.mode': 'subscribe',
        'hub.verify_token': token,
        'hub.challenge': challenge,
      });
    expect((await verify('test-verify-token', '12345').expect(200)).text).toBe('12345');
    await verify('wrong', '1').expect(403);
    const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
    const post = (signature?: string) => {
      const req = t
        .http()
        .post('/api/v1/webhooks/whatsapp/meta')
        .set('content-type', 'application/json');
      return (signature ? req.set('x-hub-signature-256', signature) : req).send(payload);
    };
    await post('sha256=deadbeef').expect(401);
    await post().expect(401);
    const signature = createHmac('sha256', 'test-app-secret').update(payload).digest('hex');
    await post(`sha256=${signature}`).expect(200);
  });

  it('never returns credentials in channel listings', async () => {
    const res = await t.http().get('/api/v1/channels').set(tenant.headers).expect(200);
    expect(res.body.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(res.body)).not.toMatch(/ciphertext|credentials/);
  });
});
