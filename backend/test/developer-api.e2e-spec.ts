import { ValidationPipe } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { createServer, IncomingHttpHeaders, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AppModule } from '../src/app.module';
import { DomainEventPublisher } from '../src/common/events/domain-event.publisher';
import { EVENTS } from '../src/common/events/event-names';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { QUEUES } from '../src/infra/queue/queue-names';
import { RedisService } from '../src/infra/redis/redis.service';
import { DeveloperApiWorkerModule } from '../src/modules/developer-api/developer-api-worker.module';
import { WebhookOutboundProcessor } from '../src/modules/developer-api/processors/webhook-outbound.processor';
import { verifyWebhookSignature } from '../src/modules/developer-api/webhook-signature';
import { TestApp, TestTenant } from './utils/test-app';

interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

describe('Developer API (e2e)', () => {
  const t = new TestApp();
  const received: Received[] = [];
  let server: Server;
  let baseUrl: string;
  let tenant: TestTenant;
  let apiKey: string;
  let processor: WebhookOutboundProcessor;
  let queue: Queue;
  let subscriptionId: string;
  let secret: string;
  let firstDeliveryId: string;

  beforeAll(async () => {
    // Loopback targets are only allowed through this flag, and only because NODE_ENV is test.
    process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS = 'true';
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        received.push({
          path: req.url ?? '',
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        res.statusCode = req.url === '/fail' ? 500 : 200;
        res.end(req.url === '/fail' ? 'boom' : 'ok');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, DeveloperApiWorkerModule],
    }).compile();
    t.app = moduleRef.createNestApplication({ rawBody: true, logger: false });
    t.app.setGlobalPrefix('api', { exclude: ['health/live', 'health/ready'] });
    t.app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    t.app.useGlobalFilters(new HttpExceptionFilter());
    await t.app.init();
    processor = t.app.get(WebhookOutboundProcessor);
    // Deliveries are driven explicitly so assertions can see the queued state first.
    await processor.worker.close();
    t.prisma = t.app.get(PrismaService);
    t.redis = t.app.get(RedisService);
    queue = t.app.get<Queue>(getQueueToken(QUEUES.WEBHOOK_OUTBOUND));
    await queue.obliterate({ force: true });
    await t.resetDatabase();
    tenant = await t.createTenant();
    const key = await t
      .http()
      .post('/api/v1/api-keys')
      .set(tenant.headers)
      .send({ name: 'hooks', scopes: ['webhooks:manage'] })
      .expect(201);
    apiKey = key.body.secret;
  });

  afterAll(async () => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS;
    await t.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('creates a subscription with an API key and returns rate limit headers', async () => {
    const res = await t
      .http()
      .post('/api/v1/webhooks/subscriptions')
      .set('x-api-key', apiKey)
      .send({ url: `${baseUrl}/hook`, events: [EVENTS.CONTACT_CREATED], description: 'primary' })
      .expect(201);
    subscriptionId = res.body.subscription.id;
    secret = res.body.secret;
    expect(secret).toMatch(/^whsec_/);
    expect(res.body.subscription.secretCiphertext).toBeUndefined();
    expect(res.headers['x-ratelimit-limit']).toBe('600');
    expect(Number(res.headers['x-ratelimit-remaining'])).toBeLessThan(600);

    const got = await t
      .http()
      .get(`/api/v1/webhooks/subscriptions/${subscriptionId}`)
      .set('x-api-key', apiKey)
      .expect(200);
    expect(got.body.secretCiphertext).toBeUndefined();
    expect(got.headers['x-ratelimit-remaining']).toBeDefined();
  });

  it('rejects unknown events and API keys without the scope', async () => {
    await t
      .http()
      .post('/api/v1/webhooks/subscriptions')
      .set('x-api-key', apiKey)
      .send({ url: `${baseUrl}/hook`, events: ['order.created'] })
      .expect(400);
    const weak = await t
      .http()
      .post('/api/v1/api-keys')
      .set(tenant.headers)
      .send({ name: 'r', scopes: ['contacts:read'] })
      .expect(201);
    await t
      .http()
      .get('/api/v1/webhooks/subscriptions')
      .set('x-api-key', weak.body.secret)
      .expect(403);
  });

  it('queues a delivery for a domain event and delivers it with a valid signature', async () => {
    await t.app
      .get(DomainEventPublisher)
      .publishAsync(EVENTS.CONTACT_CREATED, tenant.organizationId, { contactId: 'c-1' });
    const delivery = await t.prisma.webhookDelivery.findFirstOrThrow({ where: { subscriptionId } });
    firstDeliveryId = delivery.id;
    expect(delivery.status).toBe('PENDING');
    expect(await queue.getJob(`delivery:${delivery.id}:attempt-1`)).toBeDefined();

    expect(await processor.deliver(delivery.id)).toBe('DELIVERED');
    const hit = received.find((r) => r.path === '/hook') as Received;
    expect(hit).toBeDefined();
    expect(hit.headers['x-whatsapp-communication-engine-event']).toBe(EVENTS.CONTACT_CREATED);
    expect(hit.headers['x-whatsapp-communication-engine-delivery']).toBe(delivery.id);
    expect(
      verifyWebhookSignature(secret, hit.body, hit.headers['x-whatsapp-communication-engine-signature'] as string),
    ).toBe(true);
    expect(
      verifyWebhookSignature(
        'whsec_wrong',
        hit.body,
        hit.headers['x-whatsapp-communication-engine-signature'] as string,
      ),
    ).toBe(false);
    const envelope = JSON.parse(hit.body);
    expect(envelope).toMatchObject({
      id: delivery.eventId,
      type: EVENTS.CONTACT_CREATED,
      organizationId: tenant.organizationId,
      data: { contactId: 'c-1' },
    });
    const after = await t.prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(after).toMatchObject({ status: 'DELIVERED', attemptCount: 1, responseStatus: 200 });
  });

  it('schedules a retry with nextAttemptAt when the endpoint fails', async () => {
    const res = await t
      .http()
      .post('/api/v1/webhooks/subscriptions')
      .set(tenant.headers)
      .send({ url: `${baseUrl}/fail`, events: [EVENTS.CONTACT_UPDATED] })
      .expect(201);
    await t.app
      .get(DomainEventPublisher)
      .publishAsync(EVENTS.CONTACT_UPDATED, tenant.organizationId, { contactId: 'c-1' });
    const delivery = await t.prisma.webhookDelivery.findFirstOrThrow({
      where: { subscriptionId: res.body.subscription.id },
    });
    const before = Date.now();
    expect(await processor.deliver(delivery.id)).toBe('RETRY_SCHEDULED');
    const after = await t.prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(after).toMatchObject({
      status: 'FAILED',
      attemptCount: 1,
      responseStatus: 500,
      responseBody: 'boom',
    });
    const delay = (after.nextAttemptAt as Date).getTime() - before;
    expect(delay).toBeGreaterThanOrEqual(55_000);
    expect(delay).toBeLessThanOrEqual(65_000);
    const job = await queue.getJob(`delivery:${delivery.id}:attempt-2`);
    expect(job?.opts.delay).toBe(60_000);
  });

  it('replays a delivery as a new row with the same envelope', async () => {
    const res = await t
      .http()
      .post(`/api/v1/webhooks/subscriptions/${subscriptionId}/deliveries/${firstDeliveryId}/replay`)
      .set('x-api-key', apiKey)
      .expect(201);
    expect(res.body.id).not.toBe(firstDeliveryId);
    expect(res.body.status).toBe('PENDING');
    const original = await t.prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: firstDeliveryId },
    });
    expect((res.body.payload as { id: string }).id).toBe((original.payload as { id: string }).id);
    expect(await queue.getJob(`delivery:${res.body.id}:attempt-1`)).toBeDefined();
    const list = await t
      .http()
      .get(`/api/v1/webhooks/subscriptions/${subscriptionId}/deliveries?status=PENDING`)
      .set('x-api-key', apiKey)
      .expect(200);
    expect(list.body.total).toBe(1);
  });

  it('sends a test ping and serves the developer docs', async () => {
    const ping = await t
      .http()
      .post(`/api/v1/webhooks/subscriptions/${subscriptionId}/test`)
      .set('x-api-key', apiKey)
      .expect(201);
    expect(ping.body.eventType).toBe('webhook.test');
    expect(await processor.deliver(ping.body.id)).toBe('DELIVERED');
    const events = await t
      .http()
      .get('/api/v1/developer/events')
      .set('x-api-key', apiKey)
      .expect(200);
    expect(events.body.events.length).toBeGreaterThan(5);
    const sig = await t
      .http()
      .get('/api/v1/developer/signature-verification')
      .set(tenant.headers)
      .expect(200);
    expect(sig.body.snippet).toContain('timingSafeEqual');
  });

  it('isolates subscriptions between tenants', async () => {
    const other = await t.createTenant();
    await t
      .http()
      .get(`/api/v1/webhooks/subscriptions/${subscriptionId}`)
      .set(other.headers)
      .expect(404);
  });
});
