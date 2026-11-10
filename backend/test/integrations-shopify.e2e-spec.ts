import { createHmac } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { EncryptionService } from '../src/infra/crypto/encryption.service';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { RedisService } from '../src/infra/redis/redis.service';
import { AbandonedCartCron } from '../src/modules/integrations/abandoned-cart.cron';
import { IntegrationEventProcessingService } from '../src/modules/integrations/integration-event-processing.service';
import { IntegrationsWorkerModule } from '../src/modules/integrations/integrations-worker.module';
import { IntegrationEventProcessor } from '../src/modules/integrations/processors/integration-event.processor';
import { TestApp, TestTenant } from './utils/test-app';

const SECRET = 'shopify-app-secret';

describe('Shopify lifecycle and abandoned cart fallback (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  let processing: IntegrationEventProcessingService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, IntegrationsWorkerModule],
    }).compile();
    t.app = moduleRef.createNestApplication({ rawBody: true, logger: false });
    t.app.setGlobalPrefix('api', { exclude: ['health/live', 'health/ready'] });
    t.app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    t.app.useGlobalFilters(new HttpExceptionFilter());
    await t.app.init();
    // Jobs are driven explicitly, so the background BullMQ worker is stopped.
    await t.app.get(IntegrationEventProcessor).worker.close();
    t.prisma = t.app.get(PrismaService);
    t.redis = t.app.get(RedisService);
    processing = t.app.get(IntegrationEventProcessingService);
    await t.resetDatabase();
    tenant = await t.createTenant();
  });

  afterAll(async () => {
    await t.close();
  });

  async function shop(name: string) {
    const encryption = t.app.get(EncryptionService);
    return t.prisma.integration.create({
      data: {
        organizationId: tenant.organizationId,
        provider: 'SHOPIFY',
        name,
        authType: 'oauth',
        status: 'CONNECTED',
        externalAccountId: `${name}.myshopify.com`,
        credentialsCiphertext: encryption.encryptJson({
          shop: `${name}.myshopify.com`,
          accessToken: 'x',
        }).ciphertext,
        webhookSecretCiphertext: encryption.encrypt(SECRET).ciphertext,
      },
    });
  }

  async function deliver(integrationId: string, topic: string, payload: object, id: string) {
    const body = JSON.stringify(payload);
    const res = await t
      .http()
      .post(`/api/v1/webhooks/integrations/shopify/${integrationId}`)
      .set('content-type', 'application/json')
      .set('x-shopify-topic', topic)
      .set('x-shopify-webhook-id', id)
      .set('x-shopify-hmac-sha256', createHmac('sha256', SECRET).update(body).digest('base64'))
      .send(body)
      .expect(200);
    return processing.processEvent(res.body.eventId as string);
  }

  it('disconnects on app/uninstalled and notifies the organization admins', async () => {
    const integration = await shop('uninstall');
    expect(
      await deliver(
        integration.id,
        'app/uninstalled',
        { myshopify_domain: 'uninstall.myshopify.com' },
        'wh-un-1',
      ),
    ).toBe('PROCESSED');
    const row = await t.prisma.integration.findUniqueOrThrow({ where: { id: integration.id } });
    expect(row).toMatchObject({ status: 'DISCONNECTED', credentialsCiphertext: null });
    const notes = await t
      .http()
      .get('/api/v1/notifications?type=integration.uninstalled')
      .set(tenant.headers)
      .expect(200);
    expect(notes.body.items).toEqual([
      expect.objectContaining({ userId: tenant.userId, title: 'Shopify app uninstalled' }),
    ]);
    expect(notes.body.items[0].body).toContain('uninstall.myshopify.com');
  });

  it('recovers tracked checkouts from Postgres after a Redis flush', async () => {
    const integration = await shop('carts');
    const createdAt = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
    const checkout = {
      token: 'chk-flush-1',
      created_at: createdAt,
      total_price: '499.00',
      currency: 'INR',
      customer: { phone: '+919811100001', first_name: 'Ravi' },
      line_items: [{ title: 'Mug', quantity: 1, price: '499.00' }],
    };
    expect(await deliver(integration.id, 'checkouts/create', checkout, 'wh-chk-1')).toBe(
      'PROCESSED',
    );
    const tracked = await t.prisma.integrationEvent.findFirstOrThrow({
      where: { integrationId: integration.id, eventType: 'checkout.tracked' },
    });
    expect(tracked).toMatchObject({ externalEventId: 'checkout:chk-flush-1', status: 'TRACKED' });

    await t.redis.deleteByPattern(`${t.redis.keyPrefix}:integrations:checkouts:*`);
    const cron = t.app.get(AbandonedCartCron);
    expect(await cron.sweep()).toBe(1);
    const after = await t.prisma.integrationEvent.findUniqueOrThrow({ where: { id: tracked.id } });
    expect(after.status).toBe('EMITTED');
    expect(
      await t.prisma.integrationEvent.count({
        where: { integrationId: integration.id, eventType: 'cart.abandoned' },
      }),
    ).toBe(1);
    expect(await cron.sweep()).toBe(0);
  });

  it('marks a checkout completed when the order arrives', async () => {
    const integration = await shop('orders');
    await deliver(
      integration.id,
      'checkouts/create',
      { token: 'chk-done-1', created_at: new Date().toISOString(), customer: {} },
      'wh-chk-2',
    );
    await deliver(
      integration.id,
      'orders/create',
      {
        id: 5001,
        checkout_token: 'chk-done-1',
        total_price: '10.00',
        currency: 'INR',
        customer: { phone: '+919811100002' },
      },
      'wh-ord-2',
    );
    const row = await t.prisma.integrationEvent.findFirstOrThrow({
      where: { integrationId: integration.id, externalEventId: 'checkout:chk-done-1' },
    });
    expect(row.status).toBe('COMPLETED');
  });
});
