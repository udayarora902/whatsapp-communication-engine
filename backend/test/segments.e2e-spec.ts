import { SegmentsService } from '../src/modules/segments/segments.service';
import { TestApp, TestTenant } from './utils/test-app';

describe('Segments (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    tenant = await t.createTenant({ email: 'segments-owner@example.com' });
    const tag = await t
      .http()
      .post('/api/v1/tags')
      .set(tenant.headers)
      .send({ name: 'vip' })
      .expect(201);
    ids.tag = tag.body.id;
    const seed = [
      {
        key: 'a',
        phone: '+919100000001',
        city: 'Pune',
        optInStatus: 'OPTED_IN',
        attributes: { plan: 'pro', score: 10 },
      },
      {
        key: 'b',
        phone: '+919100000002',
        city: 'Mumbai',
        optInStatus: 'OPTED_IN',
        attributes: { plan: 'free' },
      },
      {
        key: 'c',
        phone: '+919100000003',
        city: 'Pune',
        optInStatus: 'OPTED_OUT',
        attributes: { plan: 'pro' },
      },
      { key: 'd', phone: '+919100000004', city: 'Delhi', optInStatus: 'UNKNOWN', attributes: {} },
    ];
    for (const s of seed) {
      const res = await t
        .http()
        .post('/api/v1/contacts')
        .set(tenant.headers)
        .send({
          phone: s.phone,
          city: s.city,
          optInStatus: s.optInStatus,
          attributes: s.attributes,
        })
        .expect(201);
      ids[s.key] = res.body.id;
    }
    await t
      .http()
      .post(`/api/v1/contacts/${ids.a}/tags`)
      .set(tenant.headers)
      .send({ tagIds: [ids.tag] })
      .expect(201);
    await t
      .http()
      .post(`/api/v1/contacts/${ids.c}/tags`)
      .set(tenant.headers)
      .send({ tagIds: [ids.tag] })
      .expect(201);
  });

  afterAll(async () => {
    await t.close();
  });

  it('previews counts for rules', async () => {
    const res = await t
      .http()
      .post('/api/v1/segments/preview')
      .set(tenant.headers)
      .send({
        rules: {
          combinator: 'and',
          conditions: [{ field: 'city', operator: 'eq', value: 'pune' }],
        },
      })
      .expect(200);
    expect(res.body.count).toBe(2);

    const attr = await t
      .http()
      .post('/api/v1/segments/preview')
      .set(tenant.headers)
      .send({
        rules: {
          combinator: 'or',
          conditions: [{ field: 'attribute', attributeKey: 'score', operator: 'gte', value: 5 }],
          groups: [
            {
              combinator: 'and',
              conditions: [{ field: 'attribute', attributeKey: 'plan', operator: 'is_not_set' }],
            },
          ],
        },
      })
      .expect(200);
    expect(attr.body.count).toBe(2);

    const isSet = await t
      .http()
      .post('/api/v1/segments/preview')
      .set(tenant.headers)
      .send({
        rules: {
          combinator: 'and',
          conditions: [{ field: 'attribute', attributeKey: 'plan', operator: 'is_set' }],
        },
      })
      .expect(200);
    expect(isSet.body.count).toBe(3);
  });

  it('rejects invalid rules with helpful messages', async () => {
    const res = await t
      .http()
      .post('/api/v1/segments/preview')
      .set(tenant.headers)
      .send({
        rules: {
          combinator: 'and',
          conditions: [{ field: 'orderCount', operator: 'contains', value: 'x' }],
        },
      })
      .expect(422);
    expect(res.body.error.details.rules[0]).toContain(
      'operator contains is not allowed for field orderCount',
    );
    await t
      .http()
      .post('/api/v1/segments/preview')
      .set(tenant.headers)
      .send({ rules: { combinator: 'nope', conditions: [] } })
      .expect(400);
  });

  it('creates a segment, lists its contacts and refreshes the cached count', async () => {
    const created = await t
      .http()
      .post('/api/v1/segments')
      .set(tenant.headers)
      .send({
        name: 'Pune VIPs',
        rules: {
          combinator: 'and',
          conditions: [
            { field: 'city', operator: 'eq', value: 'Pune' },
            { field: 'tag', operator: 'has_tag', value: 'vip' },
          ],
        },
      })
      .expect(201);
    ids.segment = created.body.id;
    expect(created.body.cachedCount).toBe(2);
    await t
      .http()
      .post('/api/v1/segments')
      .set(tenant.headers)
      .send({ name: 'Pune VIPs', rules: { combinator: 'and', conditions: [] } })
      .expect(409);

    const contacts = await t
      .http()
      .get(`/api/v1/segments/${ids.segment}/contacts`)
      .set(tenant.headers)
      .expect(200);
    expect(contacts.body.items.map((c: { id: string }) => c.id).sort()).toEqual(
      [ids.a, ids.c].sort(),
    );

    const detail = await t
      .http()
      .get(`/api/v1/segments/${ids.segment}`)
      .set(tenant.headers)
      .expect(200);
    expect(detail.body.count).toBe(2);

    await t
      .http()
      .patch(`/api/v1/segments/${ids.segment}`)
      .set(tenant.headers)
      .send({
        rules: {
          combinator: 'and',
          conditions: [{ field: 'city', operator: 'eq', value: 'Pune' }],
        },
      })
      .expect(200)
      .then((r) => expect(r.body.cachedCount).toBeNull());
    const refreshed = await t
      .http()
      .post(`/api/v1/segments/${ids.segment}/refresh-count`)
      .set(tenant.headers)
      .expect(200);
    expect(refreshed.body.cachedCount).toBe(2);
    expect(refreshed.body.countedAt).not.toBeNull();

    const other = await t.createTenant();
    await t.http().get(`/api/v1/segments/${ids.segment}`).set(other.headers).expect(404);
  });

  it('resolves contact ids in batches excluding opted out and suppressed contacts', async () => {
    const segments = t.app.get(SegmentsService);
    const collect = async (
      source: Parameters<SegmentsService['resolveContactIds']>[1],
      options?: Parameters<SegmentsService['resolveContactIds']>[2],
    ) => {
      const out: string[][] = [];
      for await (const batch of segments.resolveContactIds(
        tenant.organizationId,
        source,
        options,
      )) {
        out.push(batch);
      }
      return out;
    };
    const bySegment = await collect({ segmentId: ids.segment });
    expect(bySegment.flat()).toEqual([ids.a]);
    const includingOptedOut = await collect({ segmentId: ids.segment }, { excludeOptedOut: false });
    expect(includingOptedOut.flat().sort()).toEqual([ids.a, ids.c].sort());

    const byTag = await collect({ tagIds: [ids.tag] });
    expect(byTag.flat()).toEqual([ids.a]);

    const batches = await collect({ contactIds: [ids.a, ids.b, ids.d] }, { batchSize: 2 });
    expect(batches.map((b) => b.length)).toEqual([2, 1]);
    expect(batches.flat()).toEqual([ids.a, ids.b, ids.d].sort());

    // A suppressed phone is excluded even when the contact status has not caught up.
    await t
      .http()
      .post('/api/v1/contacts/suppressions')
      .set(tenant.headers)
      .send({ phone: '+919100000002', reason: 'test' })
      .expect(201);
    const afterSuppress = await collect({ rules: { combinator: 'and', conditions: [] } });
    expect(afterSuppress.flat().sort()).toEqual([ids.a, ids.d].sort());

    expect(await segments.isMember(tenant.organizationId, ids.segment, ids.a)).toBe(true);
    expect(await segments.isMember(tenant.organizationId, ids.segment, ids.d)).toBe(false);
  });

  it('requires segments:manage for writes', async () => {
    const owner = tenant;
    const invite = await t
      .http()
      .post('/api/v1/members/invitations')
      .set(owner.headers)
      .send({ email: 'seg-agent@example.com', role: 'support_agent' })
      .expect(201);
    const reg = await t
      .http()
      .post('/api/v1/auth/register')
      .send({
        email: 'seg-agent@example.com',
        password: 'super-secret-password-1',
        fullName: 'Agent',
      })
      .expect(201);
    const auth = `Bearer ${reg.body.tokens.accessToken}`;
    await t
      .http()
      .post('/api/v1/organizations/invitations/accept')
      .set('authorization', auth)
      .send({ token: invite.body.token })
      .expect(200);
    const headers = { authorization: auth, 'x-organization-id': owner.organizationId };
    await t.http().get('/api/v1/segments').set(headers).expect(200);
    await t
      .http()
      .post('/api/v1/segments')
      .set(headers)
      .send({ name: 'x', rules: { combinator: 'and', conditions: [] } })
      .expect(403);
    await t.http().delete(`/api/v1/segments/${ids.segment}`).set(owner.headers).expect(204);
  });
});
