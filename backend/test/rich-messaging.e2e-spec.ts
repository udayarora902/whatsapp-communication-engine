import { getQueueToken } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import { QUEUES } from '../src/infra/queue/queue-names';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { MockProvider } from '../src/modules/channels/providers/mock/mock.provider';
import { OutboundSendHandler } from '../src/modules/messaging/outbound-send.handler';
import { WebhookDispatchService } from '../src/modules/messaging/webhook-dispatch.service';
import {
  CATALOG,
  fakeCatalog,
  META_CATALOG,
  owners,
  SKUS,
  UNSYNCED,
} from './rich-messaging.harness';
import { apiClient, ApiClient } from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

describe('Rich messaging (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  let other: TestTenant;
  let as: ApiClient;
  let channelId: string;
  let contactId: string;
  const events: Array<{ name: string; payload: Record<string, unknown> }> = [];
  const mock = () => t.app.get(MockProvider, { strict: false });
  const handler = () => t.app.get(OutboundSendHandler, { strict: false });
  const dispatcher = () => t.app.get(WebhookDispatchService, { strict: false });

  beforeAll(async () => {
    await t.init((b) => b.overrideProvider(CatalogService).useValue(fakeCatalog));
    await t.resetDatabase();
    tenant = await t.createTenant();
    other = await t.createTenant();
    owners.set(CATALOG, tenant.organizationId).set(UNSYNCED, tenant.organizationId);
    as = apiClient(t, tenant.headers);
    const channel = await as.post('/channels/mock', {
      name: 'Mock',
      settings: { ignoreServiceWindow: true },
    });
    channelId = channel.id as string;
    const contact = await t.prisma.contact.create({
      data: {
        organizationId: tenant.organizationId,
        phoneE164: '+919811100000',
        optInStatus: 'OPTED_IN',
      },
    });
    contactId = contact.id;
    const emitter = t.app.get(EventEmitter2);
    for (const name of ['conversation.ad_referral', 'message.received']) {
      emitter.on(name, (e: { payload: Record<string, unknown> }) =>
        events.push({ name, payload: e.payload }),
      );
    }
  });

  afterAll(async () => {
    await t.close();
  });

  // Raw supertest bodies are untyped, which keeps assertions on error details readable.
  const reject = async (body: Record<string, unknown>) =>
    (
      await t
        .http()
        .post('/api/v1/messages')
        .set(tenant.headers)
        .send({ channelId, contactId, ...body })
        .expect(422)
    ).body;
  const getAs = async (headers: Record<string, string>, path: string) =>
    (await t.http().get(`/api/v1${path}`).set(headers).expect(200)).body;

  async function sendAndDeliver(body: Record<string, unknown>) {
    const res = await as.post('/messages', { channelId, contactId, ...body });
    await handler().handle({
      data: { messageId: res.id as string, organizationId: tenant.organizationId },
      attemptsMade: 0,
      opts: { attempts: 5 },
    });
    const row = await t.prisma.message.findUniqueOrThrow({ where: { id: res.id as string } });
    expect(row.status).toBe('ACCEPTED');
    const sent = mock().sent.find((s) => s.providerMessageId === row.providerMessageId);
    return { row, payload: sent!.payload };
  }

  async function deliverInbound(body: Record<string, unknown>) {
    const res = await as.post(`/webhooks/whatsapp/mock/${channelId}`, body, 202);
    const queue = t.app.get<Queue>(getQueueToken(QUEUES.WEBHOOK_INBOUND));
    const job = await queue.getJob(res.jobId as string);
    await dispatcher().dispatch(job!.data);
    return res.providerMessageId as string;
  }

  it('sends reply buttons, a list and a cta_url message through the send processor', async () => {
    const buttons = await sendAndDeliver({
      type: 'BUTTONS',
      buttons: {
        body: 'Did the parcel arrive?',
        buttons: [
          { id: 'yes', title: 'Yes' },
          { id: 'no', title: 'Not yet' },
        ],
      },
    });
    expect(buttons.row).toMatchObject({ type: 'INTERACTIVE', body: 'Did the parcel arrive?' });
    expect(buttons.payload).toMatchObject({
      type: 'rich',
      to: '919811100000',
      content: { kind: 'buttons', buttons: [{ id: 'yes', title: 'Yes' }, { id: 'no' }] },
    });
    const list = await sendAndDeliver({
      type: 'LIST',
      list: {
        body: 'Pick a delivery slot',
        buttonText: 'Slots',
        sections: [{ title: 'Tomorrow', rows: [{ id: 'am', title: 'Morning' }] }],
      },
    });
    expect(list.payload).toMatchObject({
      type: 'rich',
      content: { kind: 'list', buttonText: 'Slots' },
    });
    const cta = await sendAndDeliver({
      type: 'CTA_URL',
      ctaUrl: { body: 'Track it', displayText: 'Track', url: 'https://acme.test/t/1' },
    });
    expect(cta.payload).toMatchObject({
      content: { kind: 'cta_url', url: 'https://acme.test/t/1' },
    });
  });

  it('resolves catalogs for product and multi product messages', async () => {
    const product = await sendAndDeliver({
      type: 'PRODUCT',
      product: { catalogId: CATALOG, productRetailerId: 'SKU-1', body: 'Back in stock' },
    });
    expect(product.payload).toMatchObject({
      content: { kind: 'product', catalogId: META_CATALOG, productRetailerId: 'SKU-1' },
    });
    expect(product.row.payload).toMatchObject({ catalogRowId: CATALOG });
    const sections = [0, 1, 2].map((s) => ({
      title: `Group ${s}`,
      productRetailerIds: SKUS.slice(s * 10, s * 10 + 10),
    }));
    const multi = await sendAndDeliver({
      type: 'PRODUCT_LIST',
      productList: { catalogId: CATALOG, header: 'Picks', body: 'For you', sections },
    });
    expect(multi.payload).toMatchObject({
      content: { kind: 'product_list', catalogId: META_CATALOG, sections },
    });
  });

  it('rejects messages beyond Meta limits and unknown products with 422', async () => {
    const tooMany = await reject({
      type: 'BUTTONS',
      buttons: {
        body: 'x',
        buttons: ['a', 'b', 'c', 'd'].map((id) => ({ id, title: `Option ${id} is far too long` })),
      },
    });
    expect(tooMany.error).toMatchObject({ code: 'RICH_MESSAGE_INVALID' });
    expect(tooMany.error.details.errors).toContain(
      'buttons must contain between 1 and 3 reply buttons',
    );
    expect(tooMany.error.details.errors).toContain(
      'buttons[0].title must be at most 20 characters (got 24)',
    );
    const rows = Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, title: `Row ${i}` }));
    const list = await reject({
      type: 'LIST',
      list: { body: 'x', buttonText: 'Go', sections: [{ rows }] },
    });
    expect(list.error.details.errors).toEqual([
      'a list must contain between 1 and 10 rows in total (got 11)',
    ]);
    const bigMulti = await reject({
      type: 'PRODUCT_LIST',
      productList: {
        catalogId: CATALOG,
        header: 'H',
        body: 'B',
        sections: [{ title: 'All', productRetailerIds: SKUS.slice(0, 31) }],
      },
    });
    expect(bigMulti.error.details.errors).toEqual([
      'a multi product message holds at most 30 products (got 31)',
    ]);
    const unknown = await reject({
      type: 'PRODUCT',
      product: { catalogId: CATALOG, productRetailerId: 'NOPE' },
    });
    expect(unknown.error).toMatchObject({
      code: 'PRODUCTS_NOT_FOUND',
      details: { missing: ['NOPE'] },
    });
    const unsynced = await reject({
      type: 'PRODUCT',
      product: { catalogId: UNSYNCED, productRetailerId: 'SKU-1' },
    });
    expect(unsynced.error.code).toBe('CATALOG_NOT_SYNCED');
    const missing = await reject({ type: 'CATALOG' });
    expect(missing.error.code).toBe('VALIDATION_FAILED');
    expect(await t.prisma.message.count({ where: { status: 'QUEUED' } })).toBe(0);
  });

  it('sends reactions to delivered messages, contacts and location requests', async () => {
    const target = await t.prisma.message.findFirstOrThrow({
      where: { contactId, status: 'ACCEPTED' },
      orderBy: { createdAt: 'asc' },
    });
    const reaction = await sendAndDeliver({
      type: 'REACTION',
      reaction: { messageId: target.id, emoji: '\u{1F44D}' },
    });
    expect(reaction.row.type).toBe('REACTION');
    expect(reaction.payload).toMatchObject({
      content: { kind: 'reaction', messageId: target.providerMessageId },
    });
    const contacts = await sendAndDeliver({
      type: 'CONTACTS',
      contacts: [{ name: { formattedName: 'Acme Support' }, phones: [{ phone: '+919800000000' }] }],
    });
    expect(contacts.row).toMatchObject({ type: 'CONTACTS', body: 'Acme Support' });
    const location = await sendAndDeliver({
      type: 'LOCATION_REQUEST',
      locationRequest: { body: 'Where should we deliver?' },
    });
    expect(location.payload).toMatchObject({ content: { kind: 'location_request' } });
  });

  it('stores the first ad referral on the conversation and summarizes it per source', async () => {
    const referral = {
      source_url: 'https://fb.me/3cr4Wqqkv',
      source_id: '120208870012340567',
      source_type: 'ad',
      headline: 'Winter sale',
      ctwa_clid: 'ARAkLkA8rmlFeiCkt',
    };
    events.length = 0;
    await deliverInbound({ from: '+919833300000', text: 'Is this available?', referral });
    const conversation = await t.prisma.conversation.findFirstOrThrow({
      where: { organizationId: tenant.organizationId, contact: { phoneE164: '+919833300000' } },
    });
    expect(conversation.referralSourceId).toBe('120208870012340567');
    expect(conversation.referral).toMatchObject({ sourceType: 'ad', headline: 'Winter sale' });
    expect(events.find((e) => e.name === 'conversation.ad_referral')?.payload).toEqual({
      conversationId: conversation.id,
      contactId: conversation.contactId,
      sourceId: '120208870012340567',
      sourceType: 'ad',
      ctwaClid: 'ARAkLkA8rmlFeiCkt',
    });
    const received = events.find((e) => e.name === 'message.received')?.payload;
    expect(received).toMatchObject({ referral: { sourceId: '120208870012340567' }, reply: null });

    await deliverInbound({
      from: '+919833300000',
      text: 'Another ad',
      referral: { ...referral, source_id: '999' },
    });
    await deliverInbound({ from: '+919844400000', text: 'Hi', referral });
    const again = await t.prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
    expect(again.referralSourceId).toBe('120208870012340567');

    const summary = await getAs(tenant.headers, '/messages/ad-referrals/summary');
    expect(summary.sources).toEqual([
      expect.objectContaining({
        sourceId: '120208870012340567',
        sourceType: 'ad',
        headline: 'Winter sale',
        conversations: 2,
      }),
    ]);
    expect(Date.parse(summary.sources[0].firstMessageAt)).toBeLessThanOrEqual(Date.now());
    const past = await getAs(
      tenant.headers,
      '/messages/ad-referrals/summary?from=2020-01-01&to=2020-02-01',
    );
    expect(past.sources).toEqual([]);
    const foreign = await getAs(other.headers, '/messages/ad-referrals/summary');
    expect(foreign.sources).toEqual([]);
    await t.http().get('/api/v1/messages/ad-referrals/summary').expect(401);
  });
});
