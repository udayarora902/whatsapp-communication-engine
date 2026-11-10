import { getQueueToken } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import { QUEUES } from '../src/infra/queue/queue-names';
import { HttpClientService } from '../src/infra/http/http-client.service';
import { DistributedLockService } from '../src/infra/redis/distributed-lock.service';
import { ChannelCredentialsService } from '../src/modules/channels/channel-credentials.service';
import { ChannelHealthCron } from '../src/modules/channels/channel-health.cron';
import { ChannelHealthService } from '../src/modules/channels/channel-health.service';
import { MetaGraphClient } from '../src/modules/channels/providers/meta-cloud/meta-graph.client';
import { metaErrorFromResponse } from '../src/modules/channels/providers/provider.errors';
import debugToken from '../src/modules/channels/providers/meta-cloud/fixtures/debug-token.response.json';
import phoneNumbers from '../src/modules/channels/providers/meta-cloud/fixtures/phone-numbers.response.json';
import instanceCreate from '../src/modules/channels/providers/evolution/fixtures/instance-create.response.json';
import connect from '../src/modules/channels/providers/evolution/fixtures/connect.response.json';
import upsertText from '../src/modules/channels/providers/evolution/fixtures/webhook-messages-upsert.json';
import connectionUpdate from '../src/modules/channels/providers/evolution/fixtures/webhook-connection-update.json';
import { OutboundSendHandler } from '../src/modules/messaging/outbound-send.handler';
import { WebhookDispatchService } from '../src/modules/messaging/webhook-dispatch.service';
import { TestApp, TestTenant } from './utils/test-app';

const WABA = '102290129340398';
const PHONE = '106540352242922';

// Graph fake keyed by path. Health checks after signup read the phone number record.
const graphCalls: Array<{ path: string; token: string | null; options?: Record<string, unknown> }> =
  [];
let phoneFailure: unknown = null;
const fakeGraph = {
  version: 'v21.0',
  call: async (path: string, token: string | null, options?: Record<string, unknown>) => {
    graphCalls.push({ path, token, options });
    if (path === 'oauth/access_token') return { access_token: 'EAAG-business-token-0001' };
    if (path === 'debug_token') return debugToken;
    if (path === `${WABA}/phone_numbers`) return phoneNumbers;
    if (path.endsWith('/register') || path.endsWith('/subscribed_apps')) return { success: true };
    if (path === PHONE) {
      if (phoneFailure) throw phoneFailure;
      return { id: PHONE, display_phone_number: '+91 98111 11111', quality_rating: 'GREEN' };
    }
    return {};
  },
};

const httpCalls: Array<{ url: string; options: Record<string, unknown> }> = [];
const fakeHttp = {
  requestJson: async (url: string, options: Record<string, unknown> = {}) => {
    httpCalls.push({ url, options });
    const path = new URL(url).pathname;
    let body: unknown = {};
    if (path === '/instance/create') body = instanceCreate;
    else if (path.startsWith('/instance/connect/')) body = connect;
    else if (path.startsWith('/message/sendText/')) body = { key: { id: 'BAE5EVOLUTION0001' } };
    return { status: 201, headers: {}, body, rawBody: '' };
  },
};

describe('Channels onboarding (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  let config: ConfigService;
  let metaChannelId: string;
  let evolutionId: string;

  beforeAll(async () => {
    await t.init((b) =>
      b
        .overrideProvider(MetaGraphClient)
        .useValue(fakeGraph)
        .overrideProvider(HttpClientService)
        .useValue(fakeHttp),
    );
    await t.resetDatabase();
    tenant = await t.createTenant();
    config = t.app.get(ConfigService);
    config.set('meta.appId', '670843887433847');
    config.set('integrations.metaEmbeddedSignupConfigId', 'cfg-123');
  });

  afterAll(async () => {
    await t.close();
  });

  const api = () => t.http();

  it('exposes the Embedded Signup SDK configuration', async () => {
    const res = await api()
      .get('/api/v1/channels/meta-cloud/embedded-signup/config')
      .set(tenant.headers)
      .expect(200);
    expect(res.body).toEqual({
      appId: '670843887433847',
      configId: 'cfg-123',
      graphApiVersion: 'v21.0',
    });
  });

  it('completes Embedded Signup and creates a channel like the manual flow', async () => {
    const path = '/api/v1/channels/meta-cloud/embedded-signup';
    const ambiguous = await api()
      .post(path)
      .set(tenant.headers)
      .send({ code: 'AQD-signup-code-1' })
      .expect(422);
    expect(ambiguous.body.error.code).toBe('PHONE_NUMBER_SELECTION_REQUIRED');
    expect(ambiguous.body.error.details.phoneNumbers).toHaveLength(2);
    const foreign = await api()
      .post(path)
      .set(tenant.headers)
      .send({ code: 'AQD-signup-code-2', wabaId: '999999999', phoneNumberId: PHONE })
      .expect(422);
    expect(foreign.body.error.code).toBe('META_WABA_NOT_SHARED');
    expect(await t.prisma.channel.count()).toBe(0);

    graphCalls.length = 0;
    const res = await api()
      .post(path)
      .set(tenant.headers)
      .send({ code: 'AQD-signup-code-3', phoneNumberId: PHONE })
      .expect(201);
    metaChannelId = res.body.id;
    expect(res.body).toMatchObject({
      provider: 'META_CLOUD',
      status: 'CONNECTED',
      externalId: PHONE,
      name: 'Acme Retail',
    });
    expect(res.body.whatsappAccount).toMatchObject({ wabaId: WABA, webhookSubscribed: true });
    expect(JSON.stringify(res.body)).not.toMatch(/EAAG|ciphertext|pin/);
    expect(graphCalls.map((c) => c.path).slice(0, 5)).toEqual([
      'oauth/access_token',
      'debug_token',
      `${WABA}/phone_numbers`,
      `${PHONE}/register`,
      `${WABA}/subscribed_apps`,
    ]);
    const pin = (graphCalls[3].options?.body as { pin: string }).pin;
    expect(pin).toMatch(/^\d{6}$/);
    const secrets = await t.app.get(ChannelCredentialsService).decryptAll(metaChannelId);
    expect(secrets).toEqual({ access_token: 'EAAG-business-token-0001', registration_pin: pin });
    const stored = await t.prisma.providerCredential.findMany({
      where: { channelId: metaChannelId },
    });
    expect(stored.every((c) => !c.ciphertext.includes(pin))).toBe(true);
    const audit = await t.prisma.auditLog.findFirst({
      where: { resourceId: metaChannelId, action: 'channel.created' },
    });
    expect(audit?.metadata).toMatchObject({ onboarding: 'embedded_signup', wabaId: WABA });
  });

  it('rejects Evolution channels while the provider is disabled', async () => {
    const res = await api()
      .post('/api/v1/channels/evolution')
      .set(tenant.headers)
      .send({ name: 'Gateway', acknowledgeUnofficial: true })
      .expect(403);
    expect(res.body.error.code).toBe('PROVIDER_DISABLED');
  });

  it('creates an unofficial Evolution channel, pairs it and processes its webhooks', async () => {
    config.set('integrations.evolutionEnabled', true);
    config.set('integrations.evolutionBaseUrl', 'https://evolution.acme.test');
    config.set('integrations.evolutionApiKey', 'global-key');
    await api()
      .post('/api/v1/channels/evolution')
      .set(tenant.headers)
      .send({ name: 'Gateway' })
      .expect(400);
    const res = await api()
      .post('/api/v1/channels/evolution')
      .set(tenant.headers)
      .send({ name: 'Gateway', acknowledgeUnofficial: true })
      .expect(201);
    evolutionId = res.body.id;
    expect(res.body).toMatchObject({ provider: 'EVOLUTION', status: 'PENDING' });
    expect(res.body.capabilities).toMatchObject({
      unofficial: true,
      template: false,
      templateManagement: false,
    });
    expect(res.body.qr.base64).toBe(instanceCreate.qrcode.base64);
    const create = httpCalls.find((c) => c.url.endsWith('/instance/create'));
    expect((create?.options.headers as Record<string, string>).apikey).toBe('global-key');

    const qr = await api()
      .get(`/api/v1/channels/${evolutionId}/qr`)
      .set(tenant.headers)
      .expect(200);
    expect(qr.body).toMatchObject({
      channelId: evolutionId,
      pairingCode: 'WZYEH1YY',
      unofficial: true,
    });
    const listed = await api().get('/api/v1/channels').set(tenant.headers).expect(200);
    expect(
      listed.body.find((c: { id: string }) => c.id === evolutionId).capabilities.unofficial,
    ).toBe(true);
    const template = await api()
      .post('/api/v1/templates')
      .set(tenant.headers)
      .send({
        channelId: evolutionId,
        name: 'promo',
        language: 'en',
        category: 'MARKETING',
        components: [{ type: 'BODY', text: 'Hi' }],
      })
      .expect(422);
    expect(template.body.error.code).toBe('CAPABILITY_NOT_SUPPORTED');

    const hook = `/api/v1/webhooks/whatsapp/evolution/${evolutionId}`;
    await api().post(hook).set('apikey', 'wrong').send(connectionUpdate).expect(401);
    const { webhook_secret: secret } = await t.app
      .get(ChannelCredentialsService)
      .decryptAll(evolutionId);
    const queue = t.app.get<Queue>(getQueueToken(QUEUES.WEBHOOK_INBOUND));
    const dispatcher = t.app.get(WebhookDispatchService, { strict: false });
    for (const body of [connectionUpdate, upsertText]) {
      await api().post(hook).set('apikey', secret).send(body).expect(200);
      const jobs = await queue.getJobs(['waiting']);
      const job = jobs.find(
        (j) => j.data.channelId === evolutionId && j.data.body.event === body.event,
      );
      await dispatcher.dispatch(job!.data);
      await job!.remove();
    }
    const channel = await t.prisma.channel.findUniqueOrThrow({ where: { id: evolutionId } });
    expect(channel.status).toBe('CONNECTED');
    const inbound = await t.prisma.message.findFirstOrThrow({
      where: { channelId: evolutionId, direction: 'INBOUND' },
    });
    expect(inbound).toMatchObject({ provider: 'EVOLUTION', body: 'Where is my order?' });

    const sent = await api()
      .post('/api/v1/messages')
      .set(tenant.headers)
      .send({
        channelId: evolutionId,
        contactId: inbound.contactId,
        type: 'TEXT',
        text: 'On its way',
      })
      .expect(201);
    const handler = t.app.get(OutboundSendHandler, { strict: false });
    await handler.handle({
      data: { messageId: sent.body.id, organizationId: tenant.organizationId },
      attemptsMade: 0,
      opts: { attempts: 5 },
    });
    const row = await t.prisma.message.findUniqueOrThrow({ where: { id: sent.body.id } });
    expect(row).toMatchObject({ status: 'ACCEPTED', providerMessageId: 'BAE5EVOLUTION0001' });
    const send = httpCalls.find((c) => c.url.includes('/message/sendText/'));
    expect(send?.options.body).toMatchObject({ number: '919855555555', text: 'On its way' });
  });

  it('enforces the plan channel limit on every creation path', async () => {
    const res = await api()
      .post('/api/v1/channels/mock')
      .set(tenant.headers)
      .send({ name: 'Third' })
      .expect(402);
    expect(res.body.error).toMatchObject({
      code: 'PLAN_LIMIT_EXCEEDED',
      details: { kind: 'channels', limit: 2 },
    });
  });

  it('health checks connected channels in the cron and emits status transitions', async () => {
    const changes: Array<Record<string, unknown>> = [];
    t.app
      .get(EventEmitter2)
      .on('channel.status_changed', (e: { payload: Record<string, unknown> }) =>
        changes.push(e.payload),
      );
    phoneFailure = metaErrorFromResponse(401, {
      error: { code: 190, message: 'Session has expired' },
    });
    const cron = new ChannelHealthCron(
      t.prisma,
      t.app.get(DistributedLockService),
      t.app.get(ChannelHealthService),
    );
    httpCalls.length = 0;
    expect(await cron.run()).toBe(2);
    expect(httpCalls.some((c) => c.url.includes('/instance/connectionState/'))).toBe(true);
    const meta = await t.prisma.channel.findUniqueOrThrow({ where: { id: metaChannelId } });
    expect(meta.status).toBe('ERROR');
    expect(changes).toContainEqual({
      channelId: metaChannelId,
      previous: 'CONNECTED',
      status: 'ERROR',
    });
    phoneFailure = null;
  });
});
