import { TestApp, TestTenant } from './utils/test-app';
import { bearer, inviteAndAccept, makeSteppedUpAdmin, register } from './utils/security-helpers';

describe('Agency accounts (e2e)', () => {
  const t = new TestApp();
  let operator: TestTenant;
  let agency: TestTenant;
  let standard: TestTenant;
  let manager: { userId: string; accessToken: string };
  let analyst: { userId: string; accessToken: string };
  let clientId = '';

  const asIn = (token: string, organizationId: string) => ({
    ...bearer(token),
    'x-organization-id': organizationId,
  });

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    operator = await t.createTenant({ email: 'ops@whatsapp-communication-engine.test', organizationName: 'Ops' });
    await makeSteppedUpAdmin(t, operator.userId, operator.accessToken);
    agency = await t.createTenant({ email: 'owner@pixel.test', organizationName: 'Pixel Agency' });
    standard = await t.createTenant({ email: 'owner@plain.test', organizationName: 'Plain Co' });
    manager = await register(t, 'manager@pixel.test');
    await inviteAndAccept(t, agency.headers, 'manager@pixel.test', manager.accessToken, 'admin');
    analyst = await register(t, 'analyst@pixel.test');
    await inviteAndAccept(t, agency.headers, 'analyst@pixel.test', analyst.accessToken, 'analyst');
    await t
      .http()
      .post(`/api/v1/admin/organizations/${agency.organizationId}/kind`)
      .set(bearer(operator.accessToken))
      .send({ kind: 'AGENCY' })
      .expect(200);
  });

  afterAll(async () => {
    await t.close();
  });

  it('forbids client management outside agencies and without agency:manage', async () => {
    const plain = await t
      .http()
      .post('/api/v1/agency/clients')
      .set(standard.headers)
      .send({ name: 'Nope' })
      .expect(403);
    expect(plain.body.error.code).toBe('AGENCY_REQUIRED');
    await t.http().get('/api/v1/agency/clients').set(standard.headers).expect(403);
    const noPermission = await t
      .http()
      .post('/api/v1/agency/clients')
      .set(asIn(analyst.accessToken, agency.organizationId))
      .send({ name: 'Nope' })
      .expect(403);
    expect(noPermission.body.error.code).toBe('FORBIDDEN');
  });

  it('creates a standard client organization with seeded roles', async () => {
    const res = await t
      .http()
      .post('/api/v1/agency/clients')
      .set(asIn(manager.accessToken, agency.organizationId))
      .send({ name: 'Brand One', country: 'IN' })
      .expect(201);
    clientId = res.body.id;
    const client = await t.prisma.organization.findUniqueOrThrow({ where: { id: clientId } });
    expect(client).toEqual(
      expect.objectContaining({ kind: 'STANDARD', parentOrganizationId: agency.organizationId }),
    );
    const roles = await t.prisma.role.findMany({ where: { organizationId: clientId } });
    expect(roles.map((r) => r.key)).toEqual(
      expect.arrayContaining(['owner', 'admin', 'read_only']),
    );
    expect(await t.prisma.organizationMember.count({ where: { organizationId: clientId } })).toBe(
      0,
    );
    const audits = await t.prisma.auditLog.findMany({ where: { action: 'agency.client_created' } });
    expect(audits.map((a) => a.organizationId).sort()).toEqual(
      [agency.organizationId, clientId].sort(),
    );
  });

  it('gives agency managers capped access to clients without membership and audits it', async () => {
    const headers = asIn(manager.accessToken, clientId);
    await t.http().get('/api/v1/roles').set(headers).expect(200);
    const current = await t
      .http()
      .get(`/api/v1/organizations/${clientId}/current`)
      .set(headers)
      .expect(200);
    expect(current.body.role).toBe('agency:admin');
    expect(current.body.permissions).not.toContain('org:delete');
    expect(current.body.permissions).toContain('members:manage');
    await t
      .http()
      .patch(`/api/v1/organizations/${clientId}`)
      .set(headers)
      .send({ name: 'Brand One Renamed' })
      .expect(200);
    const access = await t.prisma.auditLog.findMany({
      where: { organizationId: clientId, action: 'agency.access' },
      orderBy: { createdAt: 'asc' },
    });
    expect(access.length).toBe(2);
    expect(access[0]).toEqual(
      expect.objectContaining({ actorType: 'USER', actorUserId: manager.userId }),
    );
    expect(access[0].metadata).toEqual(
      expect.objectContaining({ via: 'agency', agencyOrganizationId: agency.organizationId }),
    );
    expect(access.map((a) => (a.metadata as { method: string }).method)).toEqual(['GET', 'PATCH']);

    const denied = await t
      .http()
      .get('/api/v1/roles')
      .set(asIn(analyst.accessToken, clientId))
      .expect(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
    await t
      .http()
      .get('/api/v1/roles')
      .set(asIn(manager.accessToken, standard.organizationId))
      .expect(403);
  });

  it('caps agency access below owner: no deletion, no owner invitations', async () => {
    const headers = asIn(manager.accessToken, clientId);
    await t.http().delete(`/api/v1/organizations/${clientId}`).set(headers).expect(403);
    const owner = await t
      .http()
      .post('/api/v1/members/invitations')
      .set(headers)
      .send({ email: 'boss@brand.test', role: 'owner' })
      .expect(403);
    expect(owner.body.error.code).toBe('FORBIDDEN');
    const escalate = await t
      .http()
      .post('/api/v1/roles')
      .set(headers)
      .send({ key: 'deleter', name: 'Deleter', permissions: ['org:delete'] })
      .expect(403);
    expect(escalate.body.error.code).toBe('FORBIDDEN');
    const availability = await t
      .http()
      .patch('/api/v1/members/me/availability')
      .set(headers)
      .send({ availability: 'ONLINE' })
      .expect(403);
    expect(availability.body.error.code).toBe('FORBIDDEN');
  });

  it('lists clients with members, channels, plan and messages this month', async () => {
    const brandUser = await register(t, 'lead@brand.test');
    await inviteAndAccept(
      t,
      asIn(manager.accessToken, clientId),
      'lead@brand.test',
      brandUser.accessToken,
      'admin',
    );
    await t.createMockChannel(clientId);
    const period = new Date().toISOString().slice(0, 7);
    await t.prisma.usageLedgerEntry.createMany({
      data: [
        { organizationId: clientId, meter: 'MESSAGES_SENT', quantity: 40, periodKey: period },
        { organizationId: clientId, meter: 'MESSAGES_SENT', quantity: 2, periodKey: period },
        { organizationId: clientId, meter: 'MESSAGES_RECEIVED', quantity: 9, periodKey: period },
      ],
    });
    const list = await t
      .http()
      .get('/api/v1/agency/clients')
      .set(asIn(manager.accessToken, agency.organizationId))
      .expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toEqual(
      expect.objectContaining({
        id: clientId,
        name: 'Brand One Renamed',
        memberCount: 1,
        channelCount: 1,
        messagesThisMonth: 42,
      }),
    );
    expect(list.body.items[0]).toHaveProperty('subscription');
  });

  it('lets a client narrow the agency cap through its settings', async () => {
    const headers = asIn(manager.accessToken, clientId);
    await t
      .http()
      .patch(`/api/v1/organizations/${clientId}`)
      .set(headers)
      .send({ settings: { agency: { accessRoleKey: 'read_only' } } })
      .expect(200);
    const current = await t
      .http()
      .get(`/api/v1/organizations/${clientId}/current`)
      .set(headers)
      .expect(200);
    expect(current.body.role).toBe('agency:read_only');
    await t
      .http()
      .post('/api/v1/roles')
      .set(headers)
      .send({ key: 'helper', name: 'Helper', permissions: ['contacts:read'] })
      .expect(403);
  });

  it('refuses to nest agencies or to convert an agency that still has clients', async () => {
    const nested = await t
      .http()
      .post(`/api/v1/admin/organizations/${clientId}/kind`)
      .set(bearer(operator.accessToken))
      .send({ kind: 'AGENCY' })
      .expect(409);
    expect(nested.body.error.code).toBe('AGENCY_NESTING_NOT_ALLOWED');
    const back = await t
      .http()
      .post(`/api/v1/admin/organizations/${agency.organizationId}/kind`)
      .set(bearer(operator.accessToken))
      .send({ kind: 'STANDARD' })
      .expect(409);
    expect(back.body.error.code).toBe('AGENCY_HAS_CLIENTS');
  });

  it('detaches a client, hands ownership over and removes agency access', async () => {
    const agencyHeaders = asIn(manager.accessToken, agency.organizationId);
    const orphan = await t
      .http()
      .post(`/api/v1/agency/clients/${clientId}/detach`)
      .set(agencyHeaders)
      .send({})
      .expect(409);
    expect(orphan.body.error.code).toBe('AGENCY_CLIENT_OWNER_REQUIRED');
    const lead = await t.prisma.user.findUniqueOrThrow({ where: { email: 'lead@brand.test' } });
    await t
      .http()
      .post(`/api/v1/agency/clients/${clientId}/detach`)
      .set(agencyHeaders)
      .send({ newOwnerUserId: lead.id })
      .expect(200);
    await t.http().get('/api/v1/roles').set(asIn(manager.accessToken, clientId)).expect(403);
    const client = await t.prisma.organization.findUniqueOrThrow({ where: { id: clientId } });
    expect(client.parentOrganizationId).toBeNull();
    const member = await t.prisma.organizationMember.findFirstOrThrow({
      where: { organizationId: clientId, userId: lead.id },
      include: { role: true },
    });
    expect(member.role.key).toBe('owner');
    const list = await t.http().get('/api/v1/agency/clients').set(agencyHeaders).expect(200);
    expect(list.body.total).toBe(0);
    await t
      .http()
      .post(`/api/v1/agency/clients/${clientId}/detach`)
      .set(agencyHeaders)
      .send({})
      .expect(404);
  });
});
