import { randomUUID } from 'node:crypto';
import { Controller, Get, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { Public } from '../src/common/decorators/public.decorator';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { API_PREFIX_EXCLUDES } from '../src/infra/observability/global-prefix';
import { SkipTimeout } from '../src/infra/observability/skip-timeout.decorator';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { RedisService } from '../src/infra/redis/redis.service';
import { RetentionService } from '../src/modules/maintenance/retention.service';
import * as fx from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

const TOKEN = 'scrape-token-for-tests';
const DAY = 24 * 60 * 60 * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Exercises the global timeout interceptor without depending on a slow production endpoint.
@Public()
@Controller('v1/platform-test')
class PlatformTestController {
  @Get('slow')
  async slow() {
    await sleep(1200);
    return { ok: true };
  }

  @Get('slow-exempt')
  @SkipTimeout()
  async slowExempt() {
    await sleep(600);
    return { ok: true };
  }
}

// Mirrors TestApp.init but registers the test controller and the production prefix exclusions.
class PlatformTestApp extends TestApp {
  async init(): Promise<this> {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [PlatformTestController],
    }).compile();
    this.app = moduleRef.createNestApplication({ rawBody: true, logger: false });
    this.app.setGlobalPrefix('api', { exclude: API_PREFIX_EXCLUDES });
    this.app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    this.app.useGlobalFilters(new HttpExceptionFilter());
    await this.app.init();
    this.prisma = this.app.get(PrismaService);
    this.redis = this.app.get(RedisService);
    return this;
  }
}

describe('Platform (e2e)', () => {
  const t = new PlatformTestApp();
  let owner: TestTenant;
  let other: TestTenant;

  beforeAll(async () => {
    process.env.METRICS_TOKEN = TOKEN;
    process.env.REQUEST_TIMEOUT_MS = '400';
    process.env.GIT_SHA = 'abc1234';
    await t.init();
    await t.resetDatabase();
    owner = await t.createTenant({ organizationName: 'Platform Org' });
    other = await t.createTenant({ organizationName: 'Other Org' });
  });

  afterAll(async () => {
    delete process.env.METRICS_TOKEN;
    delete process.env.REQUEST_TIMEOUT_MS;
    await t.app.close();
  });

  describe('health', () => {
    it('serves /health/info without the api prefix', async () => {
      const res = await t.http().get('/health/info').expect(200);
      expect(res.body).toMatchObject({
        name: '@whatsapp-communication-engine/backend',
        nodeVersion: process.version,
        commitSha: 'abc1234',
      });
      expect(res.body.version).toMatch(/^\d+\.\d+\.\d+/);
      expect(typeof res.body.uptimeSeconds).toBe('number');
    });

    it('includes queue connectivity in readiness', async () => {
      const res = await t.http().get('/health/ready').expect(200);
      expect(res.body.details.queues).toMatchObject({ status: 'up', state: 'healthy' });
      expect(res.body.details.database.status).toBe('up');
    });
  });

  describe('metrics', () => {
    it('rejects scrapes without the configured token', async () => {
      await t.http().get('/metrics').expect(401);
      const res = await t.http().get('/metrics').set('authorization', 'Bearer wrong').expect(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('returns Prometheus text with the http histogram after a request', async () => {
      await t.http().get('/health/info').expect(200);
      const res = await t
        .http()
        .get('/metrics')
        .set('authorization', `Bearer ${TOKEN}`)
        .expect(200);
      expect(res.headers['content-type']).toContain('text/plain');
      expect(res.text).toContain('# TYPE whatsapp_communication_engine_http_request_duration_seconds histogram');
      expect(res.text).toMatch(
        /whatsapp_communication_engine_http_request_duration_seconds_count\{method="GET",route="\/health\/info",status="200"\} \d+/,
      );
      expect(res.text).toContain('whatsapp_communication_engine_process_cpu_user_seconds_total');
    });

    it('publishes BullMQ queue gauges', async () => {
      const text = await fx.waitFor(async () => {
        const res = await t.http().get('/metrics').set('authorization', `Bearer ${TOKEN}`);
        return res.text.includes('whatsapp_communication_engine_queue_jobs{queue="privacy",state="waiting"}')
          ? res.text
          : null;
      });
      expect(text).toContain('whatsapp_communication_engine_queue_jobs{queue="message-send",state="failed"}');
    });
  });

  describe('request timeout', () => {
    it('returns 504 REQUEST_TIMEOUT when a handler exceeds the limit', async () => {
      const res = await t.http().get('/api/v1/platform-test/slow').expect(504);
      expect(res.body.error.code).toBe('REQUEST_TIMEOUT');
    });

    it('lets handlers marked with SkipTimeout run past the limit', async () => {
      await t.http().get('/api/v1/platform-test/slow-exempt').expect(200);
    });
  });

  describe('retention settings', () => {
    const path = '/api/v1/settings/retention';

    it('returns platform defaults when no override exists', async () => {
      const res = await t.http().get(path).set(owner.headers).expect(200);
      expect(res.body).toMatchObject({ messagesDays: 730, messagesDaysOverride: null });
      expect(res.body.bounds.messagesDays).toEqual({ min: 30, max: 3650 });
    });

    it('validates bounds', async () => {
      await t.http().put(path).set(owner.headers).send({ messagesDays: 29 }).expect(400);
      await t.http().put(path).set(owner.headers).send({ messagesDays: 3651 }).expect(400);
      await t.http().put(path).set(owner.headers).send({}).expect(400);
    });

    it('stores and clears the override without touching other settings', async () => {
      await t.prisma.organization.update({
        where: { id: owner.organizationId },
        data: { settings: { inbox: { keep: true } } },
      });
      const set = await t
        .http()
        .put(path)
        .set(owner.headers)
        .send({ messagesDays: 90 })
        .expect(200);
      expect(set.body).toMatchObject({ messagesDays: 90, messagesDaysOverride: 90 });
      const cleared = await t.http().put(path).set(owner.headers).send({ messagesDays: null });
      expect(cleared.body).toMatchObject({ messagesDays: 730, messagesDaysOverride: null });
      const org = await t.prisma.organization.findUniqueOrThrow({
        where: { id: owner.organizationId },
      });
      expect(org.settings).toMatchObject({ inbox: { keep: true } });
    });

    it('requires ORG_SECURITY_MANAGE', async () => {
      const agent = await fx.inviteMember(
        t,
        owner,
        `agent-${Date.now()}@example.com`,
        'support_agent',
      );
      await t.http().get(path).set(agent.headers).expect(403);
      await t.http().put(path).set(agent.headers).send({ messagesDays: 60 }).expect(403);
    });
  });

  describe('retention run', () => {
    it('deletes expired rows in batches and keeps recent ones', async () => {
      const now = new Date();
      const old = (days: number) => new Date(now.getTime() - days * DAY);
      const orgId = owner.organizationId;
      await t.prisma.idempotencyKey.createMany({
        data: [
          { organizationId: orgId, key: 'k1', scope: 's', requestHash: 'h', expiresAt: old(1) },
          { organizationId: orgId, key: 'k2', scope: 's', requestHash: 'h', expiresAt: old(2) },
          { organizationId: orgId, key: 'k3', scope: 's', requestHash: 'h', expiresAt: old(3) },
          { organizationId: orgId, key: 'k4', scope: 's', requestHash: 'h', expiresAt: old(-1) },
        ],
      });
      const sub = await t.prisma.webhookSubscription.create({
        data: {
          organizationId: orgId,
          url: 'https://hooks.example/x',
          events: ['*'],
          secretCiphertext: 'x',
        },
      });
      const delivery = (status: 'DELIVERED' | 'EXHAUSTED' | 'PENDING', createdAt: Date) => ({
        subscriptionId: sub.id,
        eventId: randomUUID(),
        eventType: 'message.sent',
        payload: {},
        status,
        createdAt,
      });
      await t.prisma.webhookDelivery.createMany({
        data: [
          delivery('DELIVERED', old(40)),
          delivery('EXHAUSTED', old(40)),
          delivery('PENDING', old(40)),
          delivery('DELIVERED', old(1)),
        ],
      });
      await t.prisma.processedWebhookEvent.createMany({
        data: [
          { source: 'meta', externalEventId: 'old', receivedAt: old(31) },
          { source: 'meta', externalEventId: 'new', receivedAt: old(1) },
        ],
      });

      // Owner keeps messages 30 days through the override; the other org uses the 730 day default.
      await t
        .http()
        .put('/api/v1/settings/retention')
        .set(owner.headers)
        .send({ messagesDays: 30 })
        .expect(200);
      const seed = async (tenant: TestTenant) => {
        const channel = await t.createMockChannel(tenant.organizationId);
        const contact = await fx.createContact(t.prisma, tenant.organizationId);
        const conversation = await fx.createConversation(t.prisma, {
          organizationId: tenant.organizationId,
          channelId: channel.id,
          contactId: contact.id,
        });
        const oldMessage = await fx.createInboundMessage(t.prisma, conversation, 'old body');
        await t.prisma.message.update({
          where: { id: oldMessage.id },
          data: { createdAt: old(40) },
        });
        await t.prisma.messageEvent.create({
          data: { messageId: oldMessage.id, status: 'RECEIVED', occurredAt: old(40) },
        });
        const fresh = await fx.createInboundMessage(t.prisma, conversation, 'fresh body');
        return { oldId: oldMessage.id, freshId: fresh.id };
      };
      const mine = await seed(owner);
      const theirs = await seed(other);

      const result = await t.app.get(RetentionService).run(now, { batchSize: 2, pauseMs: 0 });

      expect(result.deleted).toMatchObject({
        idempotencyKeys: 3,
        webhookDeliveries: 2,
        processedWebhookEvents: 1,
        messages: 1,
        messageEvents: 1,
      });
      expect(await t.prisma.idempotencyKey.count()).toBe(1);
      const remaining = await t.prisma.webhookDelivery.findMany({
        select: { status: true, createdAt: true },
      });
      expect(remaining.map((d) => d.status).sort()).toEqual(['DELIVERED', 'PENDING']);
      expect(await t.prisma.processedWebhookEvent.count()).toBe(1);
      expect(await t.prisma.message.findUnique({ where: { id: mine.oldId } })).toBeNull();
      expect(await t.prisma.message.findUnique({ where: { id: mine.freshId } })).not.toBeNull();
      expect(await t.prisma.message.findUnique({ where: { id: theirs.oldId } })).not.toBeNull();
      const audit = await t.prisma.auditLog.findFirst({
        where: { action: 'maintenance.retention.completed', actorType: 'SYSTEM' },
      });
      expect(audit?.organizationId).toBeNull();
    });

    it('is a no-op when run again', async () => {
      const result = await t.app
        .get(RetentionService)
        .run(new Date(), { batchSize: 2, pauseMs: 0 });
      expect(Object.values(result.deleted).every((n) => n === 0)).toBe(true);
    });
  });
});
