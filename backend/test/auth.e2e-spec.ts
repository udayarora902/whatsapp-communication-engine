import { TestApp } from './utils/test-app';

describe('Auth and tenancy (e2e)', () => {
  const t = new TestApp();

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
  });

  afterAll(async () => {
    await t.close();
  });

  it('registers, logs in and rotates refresh tokens', async () => {
    const tenant = await t.createTenant({ email: 'auth-owner@example.com' });
    const login = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'auth-owner@example.com', password: 'super-secret-password-1' })
      .expect(200);
    expect(login.body.organizations).toHaveLength(1);

    const refreshed = await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tenant.refreshToken })
      .expect(200);
    expect(refreshed.body.accessToken).toBeDefined();

    await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tenant.refreshToken })
      .expect(401);
    await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshed.body.refreshToken })
      .expect(401);
  });

  it('rejects requests without an organization header on scoped routes', async () => {
    const tenant = await t.createTenant();
    const res = await t
      .http()
      .get('/api/v1/roles')
      .set('authorization', tenant.headers.authorization)
      .expect(400);
    expect(res.body.error.code).toBe('ORGANIZATION_REQUIRED');
  });

  it('prevents cross-tenant access to another organization', async () => {
    const a = await t.createTenant();
    const b = await t.createTenant();
    await t
      .http()
      .get('/api/v1/roles')
      .set('authorization', a.headers.authorization)
      .set('x-organization-id', b.organizationId)
      .expect(403);
  });

  it('enforces role permissions for invited members', async () => {
    const owner = await t.createTenant();
    const invite = await t
      .http()
      .post('/api/v1/members/invitations')
      .set(owner.headers)
      .send({ email: 'agent@example.com', role: 'support_agent' })
      .expect(201);

    const agentReg = await t
      .http()
      .post('/api/v1/auth/register')
      .send({ email: 'agent@example.com', password: 'super-secret-password-1', fullName: 'Agent' })
      .expect(201);
    const agentAuth = `Bearer ${agentReg.body.tokens.accessToken}`;
    await t
      .http()
      .post('/api/v1/organizations/invitations/accept')
      .set('authorization', agentAuth)
      .send({ token: invite.body.token })
      .expect(200);

    const agentHeaders = { authorization: agentAuth, 'x-organization-id': owner.organizationId };
    const current = await t
      .http()
      .get(`/api/v1/organizations/${owner.organizationId}/current`)
      .set(agentHeaders)
      .expect(200);
    expect(current.body.role).toBe('support_agent');
    await t.http().get('/api/v1/roles').set(agentHeaders).expect(403);
    await t.http().get('/api/v1/api-keys').set(agentHeaders).expect(403);
    await t.http().get('/api/v1/audit-logs').set(agentHeaders).expect(403);
  });

  it('scopes API keys and blocks them on user-only routes', async () => {
    const owner = await t.createTenant();
    const created = await t
      .http()
      .post('/api/v1/api-keys')
      .set(owner.headers)
      .send({ name: 'ci', scopes: ['contacts:read'] })
      .expect(201);
    const res = await t
      .http()
      .get('/api/v1/roles')
      .set('x-api-key', created.body.secret)
      .expect(403);
    expect(res.body.error.code).toBe('API_KEY_NOT_ALLOWED');
  });
});
