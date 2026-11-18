import { ALLOWED_ORIGIN, GrowthHarness, PHONE } from './growth.harness';

describe('Growth chat widget (e2e)', () => {
  const h = new GrowthHarness();
  const t = h.t;
  let widget: { id: string; publicKey: string };

  beforeAll(() => h.setup());
  afterAll(() => t.close());

  describe('chat widget', () => {
    const settings = {
      brandColor: '#123abc',
      greetingText: '</script><b>hi</b> ',
      optInForm: {
        enabled: true,
        fields: ['name', 'email'],
        consentText: 'I agree to WhatsApp updates',
      },
      tagNames: ['widget-lead'],
    };
    const create = (body: Record<string, unknown>) =>
      t.http().post('/api/v1/growth/widgets').set(h.a.headers).send(body);

    it('validates origins and colors', async () => {
      await create({
        name: 'w',
        channelId: h.channelId,
        allowedOrigins: ['http://shop.com'],
      }).expect(400);
      await create({ name: 'w', channelId: h.channelId, allowedOrigins: ['*'] }).expect(400);
      await create({
        name: 'w',
        channelId: h.channelId,
        allowedOrigins: ['https://shop.com'],
        settings: { brandColor: 'red' },
      }).expect(400);
    });

    it('creates a widget and serves its script only for active keys', async () => {
      const res = await create({
        name: 'Site',
        channelId: h.channelId,
        allowedOrigins: ['https://shop.example.com', 'https://*.brand.io'],
        settings,
      }).expect(201);
      widget = res.body;
      expect(widget.publicKey).toMatch(/^[A-Za-z0-9]{24}$/);
      const script = await t.http().get(`/widget/v1.js?key=${widget.publicKey}`).expect(200);
      expect(script.headers['content-type']).toContain('application/javascript');
      expect(script.headers['cache-control']).toBe('public, max-age=300');
      const body = script.text;
      expect(body).not.toMatch(/<\/script/i);
      expect(body).not.toContain(' ');
      expect(body).not.toContain(h.a.organizationId);
      expect(body).toContain(`https://wa.me/${PHONE.slice(1)}`);
      expect(() => new Function(body)).not.toThrow();
      await t.http().get('/widget/v1.js?key=AAAAAAAAAAAAAAAAAAAAAAAA').expect(404);
      const embed = await t
        .http()
        .get(`/api/v1/growth/widgets/${widget.id}/embed`)
        .set(h.a.headers)
        .expect(200);
      expect(embed.body.html).toContain(`/widget/v1.js?key=${widget.publicKey}`);
      await t.http().get(`/api/v1/growth/widgets/${widget.id}`).set(h.b.headers).expect(404);
    });

    it('returns the config only to allowed origins', async () => {
      const ok = await t
        .http()
        .get(`/api/v1/growth/widgets/public/${widget.publicKey}/config`)
        .set('Origin', ALLOWED_ORIGIN)
        .expect(200);
      expect(ok.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
      expect(ok.body.greetingText).toBe(settings.greetingText);
      expect(JSON.stringify(ok.body)).not.toMatch(
        new RegExp(`${h.a.organizationId}|${widget.id}|widget-lead`),
      );
      for (const origin of ['https://evil.com', 'https://brand.io', 'http://a.brand.io']) {
        const res = await t
          .http()
          .get(`/api/v1/growth/widgets/public/${widget.publicKey}/config`)
          .set('Origin', origin)
          .expect(403);
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
      }
      await t.http().get(`/api/v1/growth/widgets/public/${widget.publicKey}/config`).expect(403);
    });

    it('opts in a contact without revealing whether it existed', async () => {
      const url = `/api/v1/growth/widgets/public/${widget.publicKey}/opt-in`;
      const form = {
        phone: '+1 415 555 2671',
        name: 'Web Lead',
        email: 'Lead@Example.com',
        consent: 'true',
      };
      const first = await t
        .http()
        .post(url)
        .set('Origin', ALLOWED_ORIGIN)
        .type('form')
        .send(form)
        .expect(200);
      const second = await t
        .http()
        .post(url)
        .set('Origin', ALLOWED_ORIGIN)
        .type('form')
        .send(form)
        .expect(200);
      expect(first.body).toEqual({ ok: true });
      expect(second.body).toEqual(first.body);
      const contact = await t.prisma.contact.findFirstOrThrow({
        where: { organizationId: h.a.organizationId, phoneE164: '+14155552671' },
        include: { tagAssignments: { include: { tag: true } }, consents: true },
      });
      expect(contact).toMatchObject({
        source: 'widget',
        optInStatus: 'OPTED_IN',
        fullName: 'Web Lead',
        email: 'lead@example.com',
      });
      expect(contact.tagAssignments.map((x) => x.tag.name)).toEqual(['widget-lead']);
      const evidence = contact.consents[0].evidence as Record<string, unknown>;
      expect(evidence).toMatchObject({
        widgetId: widget.id,
        origin: ALLOWED_ORIGIN,
        consentText: 'I agree to WhatsApp updates',
      });
      expect(JSON.stringify(evidence)).not.toContain('127.0.0.1');
      await t
        .http()
        .post(url)
        .set('Origin', 'https://evil.com')
        .type('form')
        .send(form)
        .expect(403);
      await t
        .http()
        .post(url)
        .set('Origin', ALLOWED_ORIGIN)
        .type('form')
        .send({ ...form, consent: 'false' })
        .expect(400);
      await t
        .http()
        .post(url)
        .set('Origin', ALLOWED_ORIGIN)
        .type('form')
        .send({ ...form, phone: '12' })
        .expect(422);
    });

    it('rate limits opt-ins per ip', async () => {
      const res = await create({
        name: 'Second',
        channelId: h.channelId,
        allowedOrigins: [ALLOWED_ORIGIN],
        settings: { optInForm: { enabled: true } },
      }).expect(201);
      const url = `/api/v1/growth/widgets/public/${res.body.publicKey}/opt-in`;
      for (let i = 0; i < 10; i += 1) {
        await t
          .http()
          .post(url)
          .set('Origin', ALLOWED_ORIGIN)
          .type('form')
          .send({ phone: '+14155552672', consent: 'true' })
          .expect(200);
      }
      await t
        .http()
        .post(url)
        .set('Origin', ALLOWED_ORIGIN)
        .type('form')
        .send({ phone: '+14155552672', consent: 'true' })
        .expect(429);
    });

    it('stops serving deactivated widgets', async () => {
      await t
        .http()
        .patch(`/api/v1/growth/widgets/${widget.id}`)
        .set(h.a.headers)
        .send({ isActive: false })
        .expect(200);
      await t.http().get(`/widget/v1.js?key=${widget.publicKey}`).expect(404);
    });
  });

  describe('summary', () => {
    it('counts widget opt-ins and widget sourced contacts', async () => {
      const res = await t.http().get('/api/v1/growth/summary').set(h.readOnlyHeaders).expect(200);
      const optIns = Object.fromEntries(
        res.body.widgets.map((w: { name: string; optIns: number }) => [w.name, w.optIns]),
      );
      expect(optIns).toEqual({ Site: 2, Second: 10 });
      expect(res.body.newContactsBySource).toMatchObject({ widget: 2, entry_link: 0 });
      expect(res.body.totals).toMatchObject({ widgetOptIns: 12, newContacts: 2 });
      const other = await t.http().get('/api/v1/growth/summary').set(h.b.headers).expect(200);
      expect(other.body.widgets).toEqual([]);
    });
  });
});
