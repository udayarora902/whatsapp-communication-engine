import { getQueueToken } from '@nestjs/bullmq';
import { Contact } from '@prisma/client';
import { Queue } from 'bullmq';
import { QUEUES } from '../src/infra/queue/queue-names';
import { StorageService } from '../src/infra/storage/storage.service';
import { PrivacyJobRunner } from '../src/modules/privacy/privacy-job.runner';
import * as fx from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

interface RequestBody {
  id: string;
  status: string;
  type: string;
  downloadUrl?: string;
}

describe('Privacy (e2e)', () => {
  const t = new TestApp();
  let owner: TestTenant;
  let intruder: TestTenant;
  let contact: Contact;
  let originalPhone: string;
  let mediaKey: string;
  let storage: StorageService;
  let runner: PrivacyJobRunner;
  let exportRequestId: string;

  const run = (id: string) => runner.run(owner.organizationId, id);

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    storage = t.app.get(StorageService);
    runner = t.app.get(PrivacyJobRunner);
    owner = await t.createTenant({ organizationName: 'Privacy Org' });
    intruder = await t.createTenant({ organizationName: 'Intruder Org' });
    const channel = await t.createMockChannel(owner.organizationId);
    contact = await fx.createContact(t.prisma, owner.organizationId, {
      attributes: { loyalty: 'gold' },
    });
    originalPhone = contact.phoneE164;
    const conversation = await fx.createConversation(t.prisma, {
      organizationId: owner.organizationId,
      channelId: channel.id,
      contactId: contact.id,
    });
    await fx.createInboundMessage(t.prisma, conversation, 'my order number is 4411');
    mediaKey = storage.buildKey(owner.organizationId, 'media', 'photo.jpg');
    await storage.put(mediaKey, Buffer.from('jpeg-bytes'), 'image/jpeg');
    const media = await fx.createInboundMessage(t.prisma, conversation, 'see attached');
    await t.prisma.message.update({
      where: { id: media.id },
      data: { type: 'IMAGE', mediaKey, mediaMimeType: 'image/jpeg' },
    });
    const tag = await t.prisma.contactTag.create({
      data: { organizationId: owner.organizationId, name: 'vip' },
    });
    await t.prisma.contactTagAssignment.create({ data: { contactId: contact.id, tagId: tag.id } });
    await t.prisma.contactNote.create({
      data: { contactId: contact.id, body: 'prefers evenings' },
    });
    await t.prisma.consentRecord.create({
      data: {
        contactId: contact.id,
        status: 'OPTED_IN',
        source: 'web_form',
        evidence: { ip: '203.0.113.9', text: 'yes please' },
      },
    });
  });

  afterAll(async () => {
    await t.app.close();
  });

  describe('export', () => {
    it('creates one request for repeated calls and enqueues a deterministic job', async () => {
      const first = await t
        .http()
        .post(`/api/v1/privacy/contacts/${contact.id}/export`)
        .set(owner.headers)
        .expect(202);
      const second = await t
        .http()
        .post(`/api/v1/privacy/contacts/${contact.id}/export`)
        .set(owner.headers)
        .expect(202);
      expect(second.body.id).toBe(first.body.id);
      expect(first.body).toMatchObject({ type: 'EXPORT', status: 'PENDING' });
      exportRequestId = first.body.id as string;
      const queue = t.app.get<Queue>(getQueueToken(QUEUES.PRIVACY));
      const job = await queue.getJob(`privacy:${exportRequestId}:export`);
      expect(job?.data).toEqual({
        organizationId: owner.organizationId,
        requestId: exportRequestId,
      });
    });

    it('builds an archive with the contact data and serves a signed download url', async () => {
      await run(exportRequestId);
      const res = await t
        .http()
        .get(`/api/v1/privacy/requests/${exportRequestId}`)
        .set(owner.headers)
        .expect(200);
      const body = res.body as RequestBody;
      expect(body.status).toBe('COMPLETED');
      expect(body.downloadUrl).toContain('/api/v1/media/local?');
      const url = new URL(body.downloadUrl as string);
      const download = await t.http().get(`${url.pathname}${url.search}`).expect(200);
      const archive = JSON.parse(download.text) as Record<string, unknown>;
      expect(archive.format).toBe('whatsapp-communication-engine.contact-export.v1');
      expect((archive.contact as { phoneE164: string }).phoneE164).toBe(originalPhone);
      const messages = archive.messages as Array<{ body: string; mediaKey: string | null }>;
      expect(messages.map((m) => m.body).sort()).toEqual([
        'my order number is 4411',
        'see attached',
      ]);
      expect(messages.some((m) => m.mediaKey === mediaKey)).toBe(true);
      expect(archive.tags).toEqual([expect.objectContaining({ name: 'vip' })]);
      expect((archive.notes as unknown[]).length).toBe(1);
      expect((archive.consents as unknown[]).length).toBe(1);
      expect((archive.conversations as unknown[]).length).toBe(1);
    });

    it('re-running a completed export is a no-op', async () => {
      const before = await t.prisma.dataRequest.findUniqueOrThrow({
        where: { id: exportRequestId },
      });
      const after = await run(exportRequestId);
      expect(after.resultFileKey).toBe(before.resultFileKey);
      expect(after.completedAt?.getTime()).toBe(before.completedAt?.getTime());
    });

    it('lists requests for the organization only', async () => {
      const mine = await t.http().get('/api/v1/privacy/requests').set(owner.headers).expect(200);
      expect(mine.body.items.map((r: RequestBody) => r.id)).toContain(exportRequestId);
      const theirs = await t
        .http()
        .get('/api/v1/privacy/requests')
        .set(intruder.headers)
        .expect(200);
      expect(theirs.body.items).toHaveLength(0);
    });
  });

  describe('tenancy and permissions', () => {
    it('hides contacts and requests from other organizations', async () => {
      await t
        .http()
        .post(`/api/v1/privacy/contacts/${contact.id}/export`)
        .set(intruder.headers)
        .expect(404);
      await t
        .http()
        .post(`/api/v1/privacy/contacts/${contact.id}/erase`)
        .set(intruder.headers)
        .expect(404);
      await t
        .http()
        .get(`/api/v1/privacy/requests/${exportRequestId}`)
        .set(intruder.headers)
        .expect(404);
    });

    it('enforces export and erasure permissions', async () => {
      const analyst = await fx.inviteMember(
        t,
        owner,
        `analyst-${Date.now()}@example.com`,
        'analyst',
      );
      const agent = await fx.inviteMember(
        t,
        owner,
        `agent-${Date.now()}@example.com`,
        'support_agent',
      );
      await t
        .http()
        .post(`/api/v1/privacy/contacts/${contact.id}/export`)
        .set(analyst.headers)
        .expect(202);
      await t
        .http()
        .post(`/api/v1/privacy/contacts/${contact.id}/erase`)
        .set(analyst.headers)
        .expect(403);
      await t
        .http()
        .post(`/api/v1/privacy/contacts/${contact.id}/export`)
        .set(agent.headers)
        .expect(403);
    });
  });

  describe('erasure', () => {
    let erasureId: string;

    it('creates one erasure request for repeated calls', async () => {
      const first = await t
        .http()
        .post(`/api/v1/privacy/contacts/${contact.id}/erase`)
        .set(owner.headers)
        .expect(202);
      const second = await t
        .http()
        .post(`/api/v1/privacy/contacts/${contact.id}/erase`)
        .set(owner.headers)
        .expect(202);
      expect(second.body.id).toBe(first.body.id);
      erasureId = first.body.id as string;
    });

    it('anonymizes the contact, redacts messages and suppresses the number', async () => {
      const exportKey = (
        await t.prisma.dataRequest.findUniqueOrThrow({ where: { id: exportRequestId } })
      ).resultFileKey as string;
      expect(await storage.exists(exportKey)).toBe(true);
      await run(erasureId);

      const erased = await t.prisma.contact.findUniqueOrThrow({ where: { id: contact.id } });
      expect(erased.phoneE164).toMatch(/^erased:[0-9a-f]{24}$/);
      expect(erased).toMatchObject({
        firstName: null,
        lastName: null,
        fullName: null,
        email: null,
      });
      expect(erased.attributes).toEqual({});
      expect(erased.erasedAt).not.toBeNull();
      expect(erased.deletedAt).not.toBeNull();

      const messages = await t.prisma.message.findMany({ where: { contactId: contact.id } });
      expect(messages.every((m) => m.body === '[erased]' && m.mediaKey === null)).toBe(true);
      expect(await storage.exists(mediaKey)).toBe(false);
      expect(await storage.exists(exportKey)).toBe(false);

      expect(await t.prisma.contactNote.count({ where: { contactId: contact.id } })).toBe(0);
      expect(await t.prisma.contactTagAssignment.count({ where: { contactId: contact.id } })).toBe(
        0,
      );
      const consents = await t.prisma.consentRecord.findMany({ where: { contactId: contact.id } });
      expect(consents).toHaveLength(1);
      expect(consents[0].evidence).toBeNull();

      const suppression = await t.prisma.suppressionEntry.findFirst({
        where: { organizationId: owner.organizationId, phoneE164: originalPhone },
      });
      expect(suppression?.reason).toBe('privacy_erasure');
      const audit = await t.prisma.auditLog.findFirst({
        where: { organizationId: owner.organizationId, action: 'privacy.contact.erased' },
      });
      expect(audit?.metadata).toMatchObject({ requestId: erasureId, mediaDeleted: 1 });
      expect(JSON.stringify(audit?.metadata)).not.toContain(originalPhone);

      const status = await t
        .http()
        .get(`/api/v1/privacy/requests/${erasureId}`)
        .set(owner.headers)
        .expect(200);
      expect(status.body.status).toBe('COMPLETED');
      await t.http().post(`/api/v1/contacts/${contact.id}/restore`).set(owner.headers).expect(404);
    });

    it('is idempotent on re-run and on a new request', async () => {
      await run(erasureId);
      const again = await t
        .http()
        .post(`/api/v1/privacy/contacts/${contact.id}/erase`)
        .set(owner.headers)
        .expect(202);
      expect(again.body).toMatchObject({ id: erasureId, status: 'COMPLETED' });
      expect(
        await t.prisma.suppressionEntry.count({ where: { organizationId: owner.organizationId } }),
      ).toBe(1);
    });
  });
});
