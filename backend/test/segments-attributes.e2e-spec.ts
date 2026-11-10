import { TestApp, TestTenant } from './utils/test-app';

describe('Segments attribute text filters (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    tenant = await t.createTenant();
    const rows: Array<[string, Record<string, string>]> = [
      ['+919300000001', { tier: 'Gold Plus', note: '50%_off' }],
      ['+919300000002', { tier: 'GOLDEN', note: '50 percent' }],
      ['+919300000003', { tier: 'silver gold', note: 'none' }],
      ['+919300000004', { tier: 'bronze' }],
    ];
    await t.prisma.contact.createMany({
      data: rows.map(([phoneE164, attributes]) => ({
        organizationId: tenant.organizationId,
        phoneE164,
        attributes,
      })),
    });
  });

  afterAll(async () => {
    await t.close();
  });

  const count = async (operator: string, attributeKey: string, value: string) => {
    const res = await t
      .http()
      .post('/api/v1/segments/preview')
      .set(tenant.headers)
      .send({
        rules: {
          combinator: 'and',
          conditions: [{ field: 'attribute', attributeKey, operator, value }],
        },
      })
      .expect(200);
    return res.body.count as number;
  };

  it('matches contains and starts_with case insensitively', async () => {
    expect(await count('contains', 'tier', 'gold')).toBe(3);
    expect(await count('contains', 'tier', 'GOLD')).toBe(3);
    expect(await count('starts_with', 'tier', 'gold')).toBe(2);
    expect(await count('starts_with', 'tier', 'Silver')).toBe(1);
  });

  it('treats LIKE wildcards in the value literally', async () => {
    expect(await count('contains', 'note', '%_off')).toBe(1);
    expect(await count('contains', 'note', '50%')).toBe(1);
  });
});
