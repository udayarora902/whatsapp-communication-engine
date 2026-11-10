import { TestApp, TestTenant } from './utils/test-app';
import { bearer, PASSWORD } from './utils/security-helpers';

describe('Platform administration (e2e)', () => {
  const t = new TestApp();
  let admin: TestTenant;
  let customer: TestTenant;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    admin = await t.createTenant({
      email: 'operator@example.com',
      organizationName: 'Operator HQ',
    });
    await t.prisma.user.update({ where: { id: admin.userId }, data: { isPlatformAdmin: true } });
    customer = await t.createTenant({
      email: 'customer@example.com',
      organizationName: 'Acme Retail',
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('refuses non administrators', async () => {
    const res = await t
      .http()
      .get('/api/v1/admin/organizations')
      .set(bearer(customer.accessToken))
      .expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    await t
      .http()
      .post(`/api/v1/admin/users/${admin.userId}/lock`)
      .set(bearer(customer.accessToken))
      .expect(403);
    await t.http().get('/api/v1/admin/organizations').expect(401);
  });

  it('lists and searches organizations with member counts and plans', async () => {
    const all = await t
      .http()
      .get('/api/v1/admin/organizations')
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(all.body.total).toBe(2);
    const found = await t
      .http()
      .get('/api/v1/admin/organizations')
      .query({ search: 'acme', pageSize: 10 })
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(found.body.items).toHaveLength(1);
    expect(found.body.items[0]).toEqual(
      expect.objectContaining({ id: customer.organizationId, memberCount: 1, isActive: true }),
    );
    expect(found.body.items[0]).toHaveProperty('subscription');

    const detail = await t
      .http()
      .get(`/api/v1/admin/organizations/${customer.organizationId}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(detail.body.owners).toEqual([
      expect.objectContaining({ email: 'customer@example.com' }),
    ]);
    await t
      .http()
      .get('/api/v1/admin/organizations/00000000-0000-4000-8000-000000000000')
      .set(bearer(admin.accessToken))
      .expect(404);
  });

  it('suspends and reactivates an organization immediately', async () => {
    await t.http().get('/api/v1/roles').set(customer.headers).expect(200);
    const apiKey = await t
      .http()
      .post('/api/v1/api-keys')
      .set(customer.headers)
      .send({ name: 'integration', scopes: ['contacts:read'] })
      .expect(201);

    await t
      .http()
      .post(`/api/v1/admin/organizations/${customer.organizationId}/suspend`)
      .set(bearer(admin.accessToken))
      .send({ reason: 'chargeback investigation' })
      .expect(200);
    await t.http().get('/api/v1/roles').set(customer.headers).expect(403);
    await t.http().get('/api/v1/contacts').set('x-api-key', apiKey.body.secret).expect(401);

    await t
      .http()
      .post(`/api/v1/admin/organizations/${customer.organizationId}/reactivate`)
      .set(bearer(admin.accessToken))
      .send({})
      .expect(200);
    await t.http().get('/api/v1/roles').set(customer.headers).expect(200);

    const audit = await t.prisma.auditLog.findMany({
      where: {
        organizationId: customer.organizationId,
        action: { startsWith: 'admin.organization' },
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual([
      'admin.organization_suspended',
      'admin.organization_reactivated',
    ]);
    expect(audit[0]).toEqual(
      expect.objectContaining({ actorType: 'USER', actorUserId: admin.userId }),
    );
    expect(audit[0].metadata).toEqual(
      expect.objectContaining({ reason: 'chargeback investigation' }),
    );
  });

  it('finds users by email and locks and unlocks them', async () => {
    const users = await t
      .http()
      .get('/api/v1/admin/users')
      .query({ email: 'CUSTOMER@' })
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(users.body.items).toEqual([
      expect.objectContaining({
        id: customer.userId,
        isActive: true,
        mfaEnabled: false,
        organizationCount: 1,
      }),
    ]);
    expect(users.body.items[0]).not.toHaveProperty('passwordHash');

    await t
      .http()
      .post(`/api/v1/admin/users/${admin.userId}/lock`)
      .set(bearer(admin.accessToken))
      .expect(403);
    const locked = await t
      .http()
      .post(`/api/v1/admin/users/${customer.userId}/lock`)
      .set(bearer(admin.accessToken))
      .send({ reason: 'compromised' })
      .expect(200);
    expect(locked.body.revokedSessions).toBeGreaterThanOrEqual(1);
    await t.http().get('/api/v1/auth/me').set(customer.headers).expect(401);
    const login = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'customer@example.com', password: PASSWORD })
      .expect(403);
    expect(login.body.error.code).toBe('ACCOUNT_DISABLED');

    await t
      .http()
      .post(`/api/v1/admin/users/${customer.userId}/unlock`)
      .set(bearer(admin.accessToken))
      .expect(200);
    await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'customer@example.com', password: PASSWORD })
      .expect(200);
    const actions = await t.prisma.auditLog.findMany({
      where: { resourceId: customer.userId, action: { startsWith: 'admin.user' } },
      select: { action: true, actorType: true },
    });
    expect(actions).toEqual(
      expect.arrayContaining([
        { action: 'admin.user_locked', actorType: 'USER' },
        { action: 'admin.user_unlocked', actorType: 'USER' },
      ]),
    );
  });
});
