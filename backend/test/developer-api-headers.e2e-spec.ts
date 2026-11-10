import { createServer, IncomingHttpHeaders, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { getQueueToken } from '@nestjs/bullmq';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { DomainEventPublisher } from '../src/common/events/domain-event.publisher';
import { EVENTS } from '../src/common/events/event-names';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { EncryptionService } from '../src/infra/crypto/encryption.service';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { QUEUES } from '../src/infra/queue/queue-names';
import { RedisService } from '../src/infra/redis/redis.service';
import { DeveloperApiWorkerModule } from '../src/modules/developer-api/developer-api-worker.module';
import { WebhookOutboundProcessor } from '../src/modules/developer-api/processors/webhook-outbound.processor';
import { verifyWebhookSignature } from '../src/modules/developer-api/webhook-signature';
import { TestApp, TestTenant } from './utils/test-app';

describe('Developer API custom headers, schema version and timings (e2e)', () => {
  const t = new TestApp();
  const received: Array<{ headers: IncomingHttpHeaders; body: string }> = [];
  let server: Server;
  let baseUrl: string;
  let tenant: TestTenant;
  let processor: WebhookOutboundProcessor;

  beforeAll(async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS = 'true';
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        received.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
        res.end('ok');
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
    await processor.worker.close();
    t.prisma = t.app.get(PrismaService);
    t.redis = t.app.get(RedisService);
    await t.app.get<Queue>(getQueueToken(QUEUES.WEBHOOK_OUTBOUND)).obliterate({ force: true });
    await t.resetDatabase();
    tenant = await t.createTenant();
  });

  afterAll(async () => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS;
    await t.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('sends encrypted custom headers, the schema version and records the duration', async () => {
    await t
      .http()
      .post('/api/v1/webhooks/subscriptions')
      .set(tenant.headers)
      .send({
        url: `${baseUrl}/hook`,
        events: [EVENTS.CONTACT_CREATED],
        headers: { 'X-WhatsApp-Communication-Engine-Signature': 'forged' },
      })
      .expect(422);
    const created = await t
      .http()
      .post('/api/v1/webhooks/subscriptions')
      .set(tenant.headers)
      .send({
        url: `${baseUrl}/hook`,
        events: [EVENTS.CONTACT_CREATED],
        headers: { Authorization: 'Bearer receiver-token', 'X-Tenant': 'acme' },
      })
      .expect(201);
    const id = created.body.subscription.id as string;
    expect(created.body.subscription.customHeaderNames).toEqual(['Authorization', 'X-Tenant']);
    expect(JSON.stringify(created.body)).not.toContain('receiver-token');
    const row = await t.prisma.webhookSubscription.findUniqueOrThrow({ where: { id } });
    expect(row.secretCiphertext).not.toContain('receiver-token');
    expect(row.description).toBeNull();

    await t.app
      .get(DomainEventPublisher)
      .publishAsync(EVENTS.CONTACT_CREATED, tenant.organizationId, { contactId: 'c-9' });
    const delivery = await t.prisma.webhookDelivery.findFirstOrThrow({
      where: { subscriptionId: id },
    });
    expect(await processor.deliver(delivery.id)).toBe('DELIVERED');
    const hit = received[received.length - 1];
    expect(hit.headers.authorization).toBe('Bearer receiver-token');
    expect(hit.headers['x-tenant']).toBe('acme');
    expect(hit.headers['content-type']).toBe('application/json');
    const envelope = JSON.parse(hit.body);
    expect(envelope).toMatchObject({ schemaVersion: 1, type: EVENTS.CONTACT_CREATED });
    expect(envelope._delivery).toBeUndefined();
    expect(
      verifyWebhookSignature(
        created.body.secret,
        hit.body,
        hit.headers['x-whatsapp-communication-engine-signature'] as string,
      ),
    ).toBe(true);

    const logs = await t
      .http()
      .get(`/api/v1/webhooks/subscriptions/${id}/deliveries`)
      .set(tenant.headers)
      .expect(200);
    expect(typeof logs.body.items[0].durationMs).toBe('number');
    expect(logs.body.items[0].payload._delivery).toBeUndefined();

    // A replay re-sends the original envelope without the stored timing metadata.
    const replay = await t
      .http()
      .post(`/api/v1/webhooks/subscriptions/${id}/deliveries/${delivery.id}/replay`)
      .set(tenant.headers)
      .expect(201);
    expect(replay.body.payload).toEqual(envelope);

    const cleared = await t
      .http()
      .patch(`/api/v1/webhooks/subscriptions/${id}`)
      .set(tenant.headers)
      .send({ headers: null })
      .expect(200);
    expect(cleared.body.customHeaderNames).toEqual([]);
  });

  it('keeps delivering for subscriptions stored with a legacy plain secret', async () => {
    const legacy = await t.prisma.webhookSubscription.create({
      data: {
        organizationId: tenant.organizationId,
        url: `${baseUrl}/legacy`,
        events: [EVENTS.CONTACT_UPDATED],
        secretCiphertext: t.app.get(EncryptionService).encrypt('whsec_legacy').ciphertext,
      },
    });
    await t.app
      .get(DomainEventPublisher)
      .publishAsync(EVENTS.CONTACT_UPDATED, tenant.organizationId, { contactId: 'c-1' });
    const delivery = await t.prisma.webhookDelivery.findFirstOrThrow({
      where: { subscriptionId: legacy.id },
    });
    expect(await processor.deliver(delivery.id)).toBe('DELIVERED');
    const hit = received[received.length - 1];
    expect(
      verifyWebhookSignature(
        'whsec_legacy',
        hit.body,
        hit.headers['x-whatsapp-communication-engine-signature'] as string,
      ),
    ).toBe(true);
    const rotated = await t
      .http()
      .post(`/api/v1/webhooks/subscriptions/${legacy.id}/rotate-secret`)
      .set(tenant.headers)
      .expect(200);
    expect(rotated.body.secret).toMatch(/^whsec_/);
  });
});
