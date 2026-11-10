import { ValidationPipe } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { Contact } from '@prisma/client';
import { createHmac } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { DomainEvent, EVENTS } from '../src/common/events/event-names';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { EncryptionService } from '../src/infra/crypto/encryption.service';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { RedisService } from '../src/infra/redis/redis.service';
import { ContactDefaults } from '../src/modules/contacts/contacts.contracts';
import { ContactsService } from '../src/modules/contacts/contacts.service';
import { IntegrationEventProcessingService } from '../src/modules/integrations/integration-event-processing.service';
import { IntegrationsWorkerModule } from '../src/modules/integrations/integrations-worker.module';
import { IntegrationEventProcessor } from '../src/modules/integrations/processors/integration-event.processor';
import { TestApp, TestTenant } from './utils/test-app';

describe('Integrations (e2e)', () => {
  const t = new TestApp();
  let processing: IntegrationEventProcessingService;
  let tenant: TestTenant;
  let integrationId: string;
  const token = 'generic-webhook-token-0123456789';
  const emitted: DomainEvent[] = [];

  beforeAll(async () => {
    let prismaRef: PrismaService | undefined;
    // Stands in for the contacts domain until its real implementation lands.
    const fakeContacts = {
      findOrCreateByPhone: (
        organizationId: string,
        phoneE164: string,
        defaults?: ContactDefaults,
      ): Promise<Contact> =>
        (prismaRef as PrismaService).contact.upsert({
          where: { organizationId_phoneE164: { organizationId, phoneE164 } },
          create: {
            organizationId,
            phoneE164,
            firstName: defaults?.firstName,
            email: defaults?.email,
            source: defaults?.source,
          },
          update: {},
        }),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, IntegrationsWorkerModule],
    })
      .overrideProvider(ContactsService)
      .useValue(fakeContacts)
      .compile();
    t.app = moduleRef.createNestApplication({ rawBody: true, logger: false });
    t.app.setGlobalPrefix('api', { exclude: ['health/live', 'health/ready'] });
    t.app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    t.app.useGlobalFilters(new HttpExceptionFilter());
    await t.app.init();
    // Jobs are driven explicitly in this suite, so the background BullMQ worker is stopped.
    await t.app.get(IntegrationEventProcessor).worker.close();
    t.prisma = t.app.get(PrismaService);
    t.redis = t.app.get(RedisService);
    prismaRef = t.prisma;
    processing = t.app.get(IntegrationEventProcessingService);
    t.app.get(EventEmitter2).on(EVENTS.ORDER_CREATED, (event: DomainEvent) => emitted.push(event));
    await t.resetDatabase();
    tenant = await t.createTenant();
  });

  afterAll(async () => {
    await t.close();
  });

  const orderPayload = (id: string) => ({
    id,
    kind: 'purchase',
    customer: { phone: '+919876543210', email: 'buyer@example.com', name: 'Buyer' },
    order: { ref: `ord-${id}`, total: '250.75', currency: 'INR' },
  });

  it('creates a generic webhook integration without exposing secrets', async () => {
    const res = await t
      .http()
      .post('/api/v1/integrations')
      .set(tenant.headers)
      .send({
        provider: 'GENERIC_WEBHOOK',
        name: 'Store events',
        authType: 'webhook_secret',
        credentials: { token },
        config: {
          mapping: {
            eventType: { path: '$.kind', map: { purchase: 'order.created' } },
            externalEventId: '$.id',
            contact: {
              phone: '$.customer.phone',
              email: '$.customer.email',
              firstName: '$.customer.name',
            },
            order: { id: '$.order.ref', amount: '$.order.total', currency: '$.order.currency' },
          },
        },
      })
      .expect(201);
    integrationId = res.body.id;
    expect(res.body.status).toBe('CONNECTED');
    expect(res.body.credentialsCiphertext).toBeUndefined();
    expect(res.body.webhookSecretCiphertext).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain(token);
    expect(res.body.webhookUrl).toContain(
      `/webhooks/integrations/generic_webhook/${integrationId}`,
    );
  });

  it('accepts a signed webhook, processes it and updates contact commerce fields', async () => {
    const res = await t
      .http()
      .post(`/api/v1/webhooks/integrations/generic_webhook/${integrationId}`)
      .set('x-webhook-token', token)
      .send(orderPayload('evt-1'))
      .expect(200);
    expect(res.body.eventId).toBeDefined();
    const row = await t.prisma.integrationEvent.findUniqueOrThrow({
      where: { id: res.body.eventId },
    });
    expect(row).toMatchObject({
      status: 'RECEIVED',
      eventType: 'order.created',
      externalEventId: 'evt-1',
    });

    expect(await processing.processEvent(row.id)).toBe('PROCESSED');
    expect(await processing.processEvent(row.id)).toBe('ALREADY_PROCESSED');

    const contact = await t.prisma.contact.findFirstOrThrow({
      where: { organizationId: tenant.organizationId, phoneE164: '+919876543210' },
    });
    expect(contact.orderCount).toBe(1);
    expect(Number(contact.lifetimeValue)).toBeCloseTo(250.75);
    expect(contact.lastOrderId).toBe('ord-evt-1');
    expect(contact.lastOrderAt).not.toBeNull();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      organizationId: tenant.organizationId,
      payload: {
        contactId: contact.id,
        orderId: 'ord-evt-1',
        amount: 250.75,
        currency: 'INR',
        integrationId,
      },
    });
    const processed = await t.prisma.integrationEvent.findUniqueOrThrow({ where: { id: row.id } });
    expect(processed.status).toBe('PROCESSED');
    expect(processed.processedAt).not.toBeNull();
  });

  it('rejects an invalid token with 401', async () => {
    const res = await t
      .http()
      .post(`/api/v1/webhooks/integrations/generic_webhook/${integrationId}`)
      .set('x-webhook-token', 'wrong-token-wrong-token-wrong')
      .send(orderPayload('evt-2'))
      .expect(401);
    expect(res.body.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');
  });

  it('returns 200 for a duplicate externalEventId without a new row', async () => {
    const res = await t
      .http()
      .post(`/api/v1/webhooks/integrations/generic_webhook/${integrationId}`)
      .set('x-webhook-token', token)
      .send(orderPayload('evt-1'))
      .expect(200);
    expect(res.body.duplicate).toBe(true);
    expect(await t.prisma.integrationEvent.count({ where: { integrationId } })).toBe(1);
  });

  it('lists events with a status filter', async () => {
    const res = await t
      .http()
      .get(`/api/v1/integrations/${integrationId}/events?status=PROCESSED`)
      .set(tenant.headers)
      .expect(200);
    expect(res.body.total).toBe(1);
  });

  it('accepts a Shopify webhook with a valid HMAC', async () => {
    const shopSecret = 'shopify-app-secret';
    const encryption = t.app.get(EncryptionService);
    const shopify = await t.prisma.integration.create({
      data: {
        organizationId: tenant.organizationId,
        provider: 'SHOPIFY',
        name: 'Shop',
        authType: 'oauth',
        status: 'CONNECTED',
        externalAccountId: 'demo.myshopify.com',
        credentialsCiphertext: encryption.encryptJson({
          shop: 'demo.myshopify.com',
          accessToken: 'x',
        }).ciphertext,
        webhookSecretCiphertext: encryption.encrypt(shopSecret).ciphertext,
      },
    });
    const body = JSON.stringify({
      id: 1001,
      name: '#1001',
      total_price: '10.00',
      currency: 'INR',
      customer: { phone: '+919811111111' },
    });
    const hmac = createHmac('sha256', shopSecret).update(body).digest('base64');
    const res = await t
      .http()
      .post(`/api/v1/webhooks/integrations/shopify/${shopify.id}`)
      .set('content-type', 'application/json')
      .set('x-shopify-topic', 'orders/create')
      .set('x-shopify-webhook-id', 'shopify-wh-1')
      .set('x-shopify-hmac-sha256', hmac)
      .send(body)
      .expect(200);
    const row = await t.prisma.integrationEvent.findUniqueOrThrow({
      where: { id: res.body.eventId },
    });
    expect(row).toMatchObject({ eventType: 'order.created', externalEventId: 'shopify-wh-1' });
    expect(JSON.stringify(row.payload)).not.toContain(hmac);

    await t
      .http()
      .post(`/api/v1/webhooks/integrations/shopify/${shopify.id}`)
      .set('content-type', 'application/json')
      .set('x-shopify-topic', 'orders/create')
      .set('x-shopify-hmac-sha256', createHmac('sha256', 'other').update(body).digest('base64'))
      .send(body)
      .expect(401);
  });

  it('hides integrations from other tenants', async () => {
    const other = await t.createTenant();
    await t.http().get(`/api/v1/integrations/${integrationId}`).set(other.headers).expect(404);
    await t
      .http()
      .get(`/api/v1/integrations/${integrationId}/events`)
      .set(other.headers)
      .expect(404);
    const own = await t
      .http()
      .get(`/api/v1/integrations/${integrationId}`)
      .set(tenant.headers)
      .expect(200);
    expect(own.body.id).toBe(integrationId);
  });

  it('disconnects and soft deletes', async () => {
    const res = await t
      .http()
      .post(`/api/v1/integrations/${integrationId}/disconnect`)
      .set(tenant.headers)
      .expect(200);
    expect(res.body.status).toBe('DISCONNECTED');
    await t.http().delete(`/api/v1/integrations/${integrationId}`).set(tenant.headers).expect(204);
    await t.http().get(`/api/v1/integrations/${integrationId}`).set(tenant.headers).expect(404);
    const audit = await t.prisma.auditLog.findMany({
      where: { organizationId: tenant.organizationId, resourceId: integrationId },
    });
    expect(audit.map((a) => a.action).sort()).toEqual([
      'integration.created',
      'integration.deleted',
      'integration.disconnected',
    ]);
  });
});
