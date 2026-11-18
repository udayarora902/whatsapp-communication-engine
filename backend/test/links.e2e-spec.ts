import { getQueueToken } from '@nestjs/bullmq';
import { ValidationPipe } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { Job, Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { DomainEventPublisher } from '../src/common/events/domain-event.publisher';
import { DomainEvent, EVENTS } from '../src/common/events/event-names';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { API_PREFIX_EXCLUDES } from '../src/infra/observability/global-prefix';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { QUEUES } from '../src/infra/queue/queue-names';
import { RedisService } from '../src/infra/redis/redis.service';
import { LINK_EVENTS, LinkClickJobData } from '../src/modules/links/links.constants';
import { LinksWorkerModule } from '../src/modules/links/links-worker.module';
import { LinksService } from '../src/modules/links/links.service';
import { LinkClickProcessor } from '../src/modules/links/processors/link-click.processor';
import { TestApp, TestTenant } from './utils/test-app';

const BROWSER = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1';
const WHATSAPP = 'WhatsApp/2.24.1.0 A';

describe('Links (e2e)', () => {
  const t = new TestApp();
  let owner: TestTenant;
  let other: TestTenant;
  let processor: LinkClickProcessor;
  let queue: Queue<LinkClickJobData>;
  let links: LinksService;
  const seen: DomainEvent[] = [];
  let campaignId: string;
  let contactId: string;
  let campaignCode: string;

  async function drain(): Promise<Array<{ outcome: string }>> {
    const jobs = (await queue.getJobs(['waiting', 'prioritized', 'delayed'])) as Array<
      Job<LinkClickJobData>
    >;
    const out = [];
    for (const job of jobs.sort((a, b) => a.timestamp - b.timestamp)) {
      out.push(await processor.process(job));
      await job.remove();
    }
    return out;
  }

  const visit = (code: string, ua = BROWSER) =>
    t.http().get(`/l/${code}`).set('user-agent', ua).set('x-forwarded-for', '203.0.113.7');

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, LinksWorkerModule],
    }).compile();
    t.app = moduleRef.createNestApplication({ rawBody: true, logger: false });
    t.app.setGlobalPrefix('api', { exclude: API_PREFIX_EXCLUDES });
    t.app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    t.app.useGlobalFilters(new HttpExceptionFilter());
    await t.app.init();
    t.prisma = t.app.get(PrismaService);
    t.redis = t.app.get(RedisService);
    processor = t.app.get(LinkClickProcessor);
    // The real worker is closed so the test decides when clicks are processed.
    await processor.worker.close(true);
    queue = t.app.get<Queue<LinkClickJobData>>(getQueueToken(QUEUES.LINK_CLICK));
    links = t.app.get(LinksService);
    const emitter = t.app.get(EventEmitter2);
    emitter.on('link.*', (e: DomainEvent) => seen.push(e));
    await t.resetDatabase();
    await queue.obliterate({ force: true });
    owner = await t.createTenant();
    other = await t.createTenant();
    const channel = await t.createMockChannel(owner.organizationId);
    const contact = await t.prisma.contact.create({
      data: { organizationId: owner.organizationId, phoneE164: '+919876500001', fullName: 'Asha' },
    });
    contactId = contact.id;
    const campaign = await t.prisma.campaign.create({
      data: {
        organizationId: owner.organizationId,
        channelId: channel.id,
        name: 'Winter Sale',
        status: 'COMPLETED',
        totalRecipients: 1,
      },
    });
    campaignId = campaign.id;
    const sentAt = new Date(Date.now() - 3_600_000);
    await t.prisma.campaignRecipient.create({
      data: {
        campaignId,
        contactId,
        phoneE164: contact.phoneE164,
        status: 'READ',
        sentAt,
        deliveredAt: sentAt,
        readAt: sentAt,
      },
    });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await t.close();
  });

  it('creates standalone links through the API and validates targets', async () => {
    const res = await t
      .http()
      .post('/api/v1/links')
      .set(owner.headers)
      .send({ targetUrl: 'https://shop.example.com/a?x=1', utm: { content: 'hero' } })
      .expect(201);
    expect(res.body.code).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(res.body.shortUrl).toMatch(new RegExp(`/l/${res.body.code}$`));
    for (const targetUrl of ['http://127.0.0.1/x', 'javascript:alert(1)', 'https://db.internal']) {
      await t.http().post('/api/v1/links').set(owner.headers).send({ targetUrl }).expect(422);
    }
    await t
      .http()
      .post('/api/v1/links')
      .set(owner.headers)
      .send({ targetUrl: 'https://a.example.com', utm: { nope: 'x' } })
      .expect(400);
  });

  it('redirects with UTM parameters and safe headers, and 404s unknown or expired codes', async () => {
    const created = await links.createTrackedLink('https://shop.example.com/p', {
      organizationId: owner.organizationId,
      utm: { content: 'banner' },
    });
    const res = await visit(created.code).expect(302);
    const location = new URL(res.headers.location);
    expect(location.searchParams.get('utm_source')).toBe('whatsapp-communication-engine');
    expect(location.searchParams.get('utm_medium')).toBe('whatsapp');
    expect(location.searchParams.get('utm_content')).toBe('banner');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    const missing = await visit('Zz9Zz9Zz').expect(404);
    expect(missing.text).toContain('Link not found');
    expect(missing.text).not.toMatch(/at \w+ \(/);
    await visit('bad!code').expect(404);
    const expired = await t.prisma.trackedLink.create({
      data: {
        organizationId: owner.organizationId,
        code: 'Expired01',
        targetUrl: 'https://shop.example.com/old',
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    await visit(expired.code).expect(404);
    expect((await drain()).map((r) => r.outcome)).toEqual(['recorded']);
  });

  it('records human and bot clicks, counts unique clicks and sets recipient clickedAt once', async () => {
    seen.length = 0;
    const created = await links.createTrackedLink('https://shop.example.com/winter', {
      organizationId: owner.organizationId,
      campaignId,
      contactId,
      variantKey: 'A',
    });
    campaignCode = created.code;
    const stored = await t.prisma.trackedLink.findUniqueOrThrow({ where: { id: created.id } });
    expect(new URL(stored.targetUrl).searchParams.get('utm_campaign')).toBe('winter-sale');

    await visit(campaignCode, WHATSAPP).expect(302);
    await visit(campaignCode).expect(302);
    expect((await drain()).map((r) => r.outcome)).toEqual(['bot', 'recorded']);
    const recipient = await t.prisma.campaignRecipient.findFirstOrThrow({ where: { campaignId } });
    expect(recipient.clickedAt).not.toBeNull();

    await visit(campaignCode).expect(302);
    const [job] = (await queue.getJobs(['waiting'])) as Array<Job<LinkClickJobData>>;
    await processor.process(job);
    expect(await processor.process(job)).toEqual({ outcome: 'duplicate' });
    await job.remove();

    const link = await t.prisma.trackedLink.findUniqueOrThrow({ where: { id: created.id } });
    expect(link.clickCount).toBe(2);
    expect(link.firstClickedAt).not.toBeNull();
    const after = await t.prisma.campaignRecipient.findFirstOrThrow({ where: { campaignId } });
    expect(after.clickedAt).toEqual(recipient.clickedAt);
    const clicks = await t.prisma.linkClick.findMany({ where: { linkId: created.id } });
    expect(clicks).toHaveLength(3);
    expect(clicks.filter((c) => c.isBot)).toHaveLength(1);
    expect(clicks.every((c) => c.ipHash && !c.ipHash.includes('203.0.113'))).toBe(true);

    const clicked = seen.filter((e) => e.name === LINK_EVENTS.CLICKED);
    expect(clicked).toHaveLength(2);
    expect(clicked[0].payload).toMatchObject({
      linkId: created.id,
      campaignId,
      contactId,
      variantKey: 'A',
      firstClick: true,
    });

    const summary = await t
      .http()
      .get('/api/v1/links/summary')
      .query({ campaignId })
      .set(owner.headers)
      .expect(200);
    expect(summary.body).toMatchObject({ totalClicks: 2, uniqueClicks: 1, botClicks: 1 });
    expect(summary.body.topLinks[0].targetUrl).toContain('/winter');
  });

  it('lists links and shows the click timeline', async () => {
    const list = await t
      .http()
      .get('/api/v1/links')
      .query({ campaignId, pageSize: 10 })
      .set(owner.headers)
      .expect(200);
    expect(list.body.total).toBe(1);
    const id = list.body.items[0].id;
    const detail = await t.http().get(`/api/v1/links/${id}`).set(owner.headers).expect(200);
    expect(detail.body.timeline).toHaveLength(3);
    expect(detail.body.daily[0]).toMatchObject({ clicks: 2, botClicks: 1 });
    expect(detail.body.timeline[0].ipHash).toBeUndefined();
  });

  it('attributes order revenue to the clicked campaign recipient', async () => {
    seen.length = 0;
    const events = t.app.get(DomainEventPublisher);
    const order = { contactId, amount: '1499.50', currency: 'inr', integrationId: campaignId };
    await events.publishAsync(EVENTS.ORDER_CREATED, owner.organizationId, {
      ...order,
      orderId: 'order-1',
    });
    const recipient = await t.prisma.campaignRecipient.findFirstOrThrow({ where: { campaignId } });
    expect(recipient.convertedAt).not.toBeNull();
    expect(recipient.revenueMinor).toBe(149950);
    expect(seen.find((e) => e.name === LINK_EVENTS.CONVERSION)?.payload).toEqual({
      campaignId,
      contactId,
      orderId: 'order-1',
      revenueMinor: 149950,
      currency: 'INR',
    });
    await events.publishAsync(EVENTS.ORDER_CREATED, owner.organizationId, {
      ...order,
      amount: 10,
      orderId: 'order-2',
    });
    const again = await t.prisma.campaignRecipient.findFirstOrThrow({ where: { campaignId } });
    expect(again.revenueMinor).toBe(149950);
    // An order from another tenant for the same contact id never touches this recipient.
    await events.publishAsync(EVENTS.ORDER_CREATED, other.organizationId, {
      ...order,
      orderId: 'order-3',
    });
    expect(seen.filter((e) => e.name === LINK_EVENTS.CONVERSION)).toHaveLength(1);
    const funnel = await t
      .http()
      .get('/api/v1/analytics/funnel')
      .query({ campaignId })
      .set(owner.headers)
      .expect(200);
    expect(funnel.body).toMatchObject({ sent: 1, delivered: 1, read: 1, clicked: 1, converted: 1 });
  });

  it('isolates tenants and enforces permissions', async () => {
    const link = await t.prisma.trackedLink.findUniqueOrThrow({ where: { code: campaignCode } });
    await t.http().get(`/api/v1/links/${link.id}`).set(other.headers).expect(404);
    await t
      .http()
      .get('/api/v1/links/summary')
      .query({ campaignId })
      .set(other.headers)
      .expect(404);
    await t
      .http()
      .get('/api/v1/analytics/funnel')
      .query({ campaignId })
      .set(other.headers)
      .expect(404);
    const list = await t.http().get('/api/v1/links').set(other.headers).expect(200);
    expect(list.body.total).toBe(0);
    const role = await t.prisma.role.findFirstOrThrow({
      where: { organizationId: owner.organizationId, key: 'read_only' },
    });
    await t.prisma.organizationMember.create({
      data: { organizationId: owner.organizationId, userId: other.userId, roleId: role.id },
    });
    const reader = { ...other.headers, 'x-organization-id': owner.organizationId };
    await t.http().get('/api/v1/links').set(reader).expect(200);
    await t
      .http()
      .post('/api/v1/links')
      .set(reader)
      .send({ targetUrl: 'https://a.example.com' })
      .expect(403);
  });
});
