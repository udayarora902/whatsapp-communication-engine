import { randomUUID } from 'node:crypto';
import { GrowthHarness, PHONE } from './growth.harness';

describe('Growth entry links (e2e)', () => {
  const h = new GrowthHarness();
  const t = h.t;
  let link: { id: string; slug: string; shortUrl: string };

  beforeAll(() => h.setup());
  afterAll(() => t.close());

  describe('entry links', () => {
    it('rejects channels without a phone number or from another tenant', async () => {
      const bare = await t.createMockChannel(h.a.organizationId);
      for (const id of [bare.id, h.channelB]) {
        await t
          .http()
          .post('/api/v1/growth/links')
          .set(h.a.headers)
          .send({ name: 'x', channelId: id })
          .expect(422);
      }
    });

    it('creates a link with a generated slug', async () => {
      const res = await t
        .http()
        .post('/api/v1/growth/links')
        .set(h.a.headers)
        .send({
          name: 'Summer',
          channelId: h.channelId,
          prefilledText: 'Hi! I want the summer offer',
          tagNames: ['summer-promo'],
          utm: { source: 'instagram' },
        })
        .expect(201);
      link = res.body;
      expect(link.slug).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
      expect(link.shortUrl.endsWith(`/w/${link.slug}`)).toBe(true);
    });

    it('redirects to wa.me with the reference token and counts clicks', async () => {
      const res = await t.http().get(`/w/${link.slug}`).expect(302);
      const location = new URL(res.headers.location);
      expect(`${location.origin}${location.pathname}`).toBe(`https://wa.me/${PHONE.slice(1)}`);
      expect(location.searchParams.get('text')).toBe(
        `Hi! I want the summer offer\n(ref: ${link.slug})`,
      );
      await t.http().get(`/w/${link.slug.toLowerCase()}`).expect(302);
      const row = await t.prisma.whatsAppEntryLink.findUniqueOrThrow({ where: { id: link.id } });
      expect(row.clickCount).toBe(2);
    });

    it('returns 404 for unknown and inactive slugs', async () => {
      await t.http().get('/w/ZZZZZZZZ').expect(404);
      await t
        .http()
        .patch(`/api/v1/growth/links/${link.id}`)
        .set(h.a.headers)
        .send({ isActive: false })
        .expect(200);
      const res = await t.http().get(`/w/${link.slug}`).expect(404);
      expect(JSON.stringify(res.body)).not.toContain(h.a.organizationId);
      await t
        .http()
        .patch(`/api/v1/growth/links/${link.id}`)
        .set(h.a.headers)
        .send({ isActive: true })
        .expect(200);
    });

    it('serves QR codes as SVG for the short link and the wa.me URL', async () => {
      for (const query of ['', '?target=wa']) {
        const res = await t
          .http()
          .get(`/api/v1/growth/links/${link.id}/qr.svg${query}`)
          .set(h.a.headers)
          .responseType('blob')
          .expect(200);
        expect(res.headers['content-type']).toContain('image/svg+xml');
        const svg = (res.body as Buffer).toString('utf8');
        expect(svg).toMatch(
          /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]* viewBox="0 0 \d+ \d+"/,
        );
        expect(svg.endsWith('</svg>')).toBe(true);
      }
      await t
        .http()
        .get(`/api/v1/growth/links/${link.id}/qr.svg?target=x`)
        .set(h.a.headers)
        .expect(400);
    });

    it('attributes the first inbound message, tags the contact and records consent once', async () => {
      const ids = await h.conversation(h.a.organizationId, h.channelId, '+15550200001');
      const messageId = randomUUID();
      await h.receive(
        h.a.organizationId,
        ids,
        `Hi! I want the summer offer\n(ref: ${link.slug})`,
        messageId,
      );
      await h.receive(h.a.organizationId, ids, `again (ref: ${link.slug})`, messageId);
      const conv = await t.prisma.conversation.findUniqueOrThrow({
        where: { id: ids.conversationId },
      });
      expect(conv.entryLinkId).toBe(link.id);
      const row = await t.prisma.whatsAppEntryLink.findUniqueOrThrow({ where: { id: link.id } });
      expect(row.conversationCount).toBe(1);
      const tags = await t.prisma.contactTagAssignment.findMany({
        where: { contactId: ids.contactId },
        include: { tag: true },
      });
      expect(tags.map((x) => x.tag.name)).toEqual(['summer-promo']);
      const consents = await t.prisma.consentRecord.findMany({
        where: { contactId: ids.contactId },
      });
      expect(consents).toHaveLength(1);
      expect(consents[0]).toMatchObject({ source: 'entry_link', status: 'OPTED_IN' });
      expect(
        h.growthEvents.filter((e) => e.name === 'growth.entry_link_conversation'),
      ).toHaveLength(1);
      expect(h.growthEvents[0].payload).toEqual({ entryLinkId: link.id, ...ids });
    });

    it('skips consent when the organization disables implied opt in', async () => {
      await t.prisma.organization.update({
        where: { id: h.a.organizationId },
        data: { settings: { growth: { entryLinkImpliesOptIn: false } } },
      });
      const ids = await h.conversation(h.a.organizationId, h.channelId, '+15550200002');
      await h.receive(h.a.organizationId, ids, `(ref: ${link.slug})`);
      const conv = await t.prisma.conversation.findUniqueOrThrow({
        where: { id: ids.conversationId },
      });
      expect(conv.entryLinkId).toBe(link.id);
      expect(await t.prisma.consentRecord.count({ where: { contactId: ids.contactId } })).toBe(0);
      await t.prisma.organization.update({
        where: { id: h.a.organizationId },
        data: { settings: {} },
      });
    });

    it('never attributes a token to another tenant', async () => {
      const ids = await h.conversation(h.b.organizationId, h.channelB, '+15550200003');
      await h.receive(h.b.organizationId, ids, `(ref: ${link.slug})`);
      const conv = await t.prisma.conversation.findUniqueOrThrow({
        where: { id: ids.conversationId },
      });
      expect(conv.entryLinkId).toBeNull();
      for (const path of [
        `/api/v1/growth/links/${link.id}`,
        `/api/v1/growth/links/${link.id}/qr.svg`,
      ]) {
        await t.http().get(path).set(h.b.headers).expect(404);
      }
      await t
        .http()
        .patch(`/api/v1/growth/links/${link.id}`)
        .set(h.b.headers)
        .send({ name: 'x' })
        .expect(404);
      const list = await t.http().get('/api/v1/growth/links').set(h.b.headers).expect(200);
      expect(list.body.total).toBe(0);
    });

    it('enforces growth permissions', async () => {
      await t.http().get('/api/v1/growth/links').set(h.readOnlyHeaders).expect(200);
      await t
        .http()
        .post('/api/v1/growth/links')
        .set(h.readOnlyHeaders)
        .send({ name: 'x', channelId: h.channelId })
        .expect(403);
      await t.http().get('/api/v1/growth/widgets').set(h.readOnlyHeaders).expect(403);
      await t.http().get('/api/v1/growth/links').expect(401);
    });

    it('deletes links within the tenant only', async () => {
      const res = await t
        .http()
        .post('/api/v1/growth/links')
        .set(h.a.headers)
        .send({ name: 'Temp', channelId: h.channelId })
        .expect(201);
      await t.http().delete(`/api/v1/growth/links/${res.body.id}`).set(h.b.headers).expect(404);
      await t.http().delete(`/api/v1/growth/links/${res.body.id}`).set(h.a.headers).expect(204);
      await t.http().get(`/w/${res.body.slug}`).expect(404);
    });
  });

  describe('summary', () => {
    it('reports clicks, conversations and new contacts by source', async () => {
      const res = await t.http().get('/api/v1/growth/summary').set(h.readOnlyHeaders).expect(200);
      const entry = res.body.entryLinks.find((l: { id: string }) => l.id === link.id);
      expect(entry).toMatchObject({
        clicks: 2,
        conversationsStarted: 2,
        conversionRate: 1,
        lifetimeClicks: 2,
      });
      expect(res.body.widgets).toEqual([]);
      expect(res.body.newContactsBySource).toEqual({
        entry_link: 2,
        widget: 0,
        whatsapp_inbound: 0,
        import: 0,
        api: 0,
        other: 0,
      });
      expect(res.body.totals).toMatchObject({
        clicks: 2,
        conversationsStarted: 2,
        widgetOptIns: 0,
        newContacts: 2,
      });
      const other = await t.http().get('/api/v1/growth/summary').set(h.b.headers).expect(200);
      expect(other.body.entryLinks).toEqual([]);
      expect(other.body.newContactsBySource.whatsapp_inbound).toBe(1);
      await t
        .http()
        .get('/api/v1/growth/summary?from=2026-02-01T00:00:00Z&to=2026-01-01T00:00:00Z')
        .set(h.a.headers)
        .expect(422);
    });
  });
});
