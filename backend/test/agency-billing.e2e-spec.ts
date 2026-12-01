import { InvoiceStatus } from '@prisma/client';
import { bearer, inviteAndAccept, makeSteppedUpAdmin, register } from './utils/security-helpers';
import { TestApp, TestTenant } from './utils/test-app';

describe('Agency consolidated billing (e2e)', () => {
  const t = new TestApp();
  let agency: TestTenant;
  let otherAgency: TestTenant;
  let standard: TestTenant;
  let analyst: { userId: string; accessToken: string };
  const clients: string[] = [];
  let invoiceCounter = 0;

  const asIn = (token: string, organizationId: string) => ({
    ...bearer(token),
    'x-organization-id': organizationId,
  });

  const makeAgency = async (operatorToken: string, organizationId: string) =>
    t
      .http()
      .post(`/api/v1/admin/organizations/${organizationId}/kind`)
      .set(bearer(operatorToken))
      .send({ kind: 'AGENCY' })
      .expect(200);

  const createClient = async (owner: TestTenant, name: string) =>
    (await t.http().post('/api/v1/agency/clients').set(owner.headers).send({ name }).expect(201))
      .body.id as string;

  const invoice = (organizationId: string, status: InvoiceStatus, total: number, start: string) => {
    invoiceCounter += 1;
    const periodStart = new Date(start);
    return t.prisma.invoice.create({
      data: {
        organizationId,
        number: `QR-TEST-${invoiceCounter}`,
        status,
        currency: 'INR',
        subtotalMinor: total,
        totalMinor: total,
        lineItems: [],
        periodStart,
        periodEnd: new Date(periodStart.getTime() + 30 * 86_400_000),
      },
    });
  };

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    const operator = await t.createTenant({ email: 'ops@billing.test', organizationName: 'Ops' });
    await makeSteppedUpAdmin(t, operator.userId, operator.accessToken);
    agency = await t.createTenant({ email: 'owner@pixel-billing.test', organizationName: 'Pixel' });
    otherAgency = await t.createTenant({ email: 'owner@rival.test', organizationName: 'Rival' });
    standard = await t.createTenant({ email: 'owner@plain-billing.test' });
    analyst = await register(t, 'analyst@pixel-billing.test');
    await inviteAndAccept(
      t,
      agency.headers,
      'analyst@pixel-billing.test',
      analyst.accessToken,
      'analyst',
    );
    await makeAgency(operator.accessToken, agency.organizationId);
    await makeAgency(operator.accessToken, otherAgency.organizationId);
    clients.push(await createClient(agency, 'Brand One'), await createClient(agency, 'Brand Two'));
    const rival = await createClient(otherAgency, 'Rival Brand');

    const growth = await t.prisma.plan.findUniqueOrThrow({ where: { key: 'growth' } });
    await t.prisma.subscription.create({
      data: {
        organizationId: clients[0],
        planId: growth.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date('2026-11-01T00:00:00Z'),
        currentPeriodEnd: new Date('2026-12-01T00:00:00Z'),
      },
    });
    const usage = (organizationId: string, meter: 'MESSAGES_SENT' | 'AI_RUNS', quantity: number) =>
      t.prisma.usageLedgerEntry.create({
        data: { organizationId, meter, quantity, periodKey: '2026-11' },
      });
    await usage(clients[0], 'MESSAGES_SENT', 1500);
    await usage(clients[0], 'MESSAGES_SENT', 500);
    await usage(clients[0], 'AI_RUNS', 40);
    await usage(clients[1], 'MESSAGES_SENT', 300);
    await usage(rival, 'MESSAGES_SENT', 99999);
    await t.prisma.usageLedgerEntry.create({
      data: {
        organizationId: clients[1],
        meter: 'MESSAGES_SENT',
        quantity: 7,
        periodKey: '2026-10',
      },
    });
    await invoice(clients[0], 'PAID', 499900, '2026-11-01T00:00:00Z');
    await invoice(clients[1], 'OPEN', 149900, '2026-11-15T00:00:00Z');
    await invoice(clients[1], 'DRAFT', 1000, '2026-11-15T00:00:00Z');
    await invoice(clients[1], 'PAID', 2000, '2026-10-01T00:00:00Z');
    await invoice(rival, 'PAID', 777700, '2026-11-01T00:00:00Z');
  });

  afterAll(async () => {
    await t.close();
  });

  it('rolls up plan, usage, limits and invoices per client and for the agency', async () => {
    const res = await t
      .http()
      .get('/api/v1/agency/billing?period=2026-11')
      .set(agency.headers)
      .expect(200);
    const body = res.body;
    expect(body).toMatchObject({ period: '2026-11', page: 1, total: 2, hasMore: false });
    const [one, two] = body.items;
    expect(one).toMatchObject({
      id: clients[0],
      name: 'Brand One',
      subscription: { status: 'ACTIVE', planKey: 'growth', cancelAtPeriodEnd: false },
      invoices: [{ currency: 'INR', openCount: 0, openMinor: 0, paidCount: 1, paidMinor: 499900 }],
    });
    expect(one.usage.MESSAGES_SENT).toEqual({ total: 2000, limit: 200000, percentage: 1 });
    expect(one.usage.AI_RUNS).toMatchObject({ total: 40, limit: 20000 });
    expect(two).toMatchObject({ id: clients[1], subscription: null });
    expect(two.usage.MESSAGES_SENT).toEqual({ total: 300, limit: null, percentage: null });
    expect(two.invoices).toEqual([
      { currency: 'INR', openCount: 1, openMinor: 149900, paidCount: 0, paidMinor: 0 },
    ]);
    expect(body.totals).toMatchObject({
      clients: 2,
      subscriptionsByStatus: { ACTIVE: 1 },
      invoices: [
        { currency: 'INR', openCount: 1, openMinor: 149900, paidCount: 1, paidMinor: 499900 },
      ],
    });
    expect(body.totals.usage).toMatchObject({ MESSAGES_SENT: 2300, AI_RUNS: 40 });

    // Agency wide totals cover every client even when the page shows only some of them.
    const paged = await t
      .http()
      .get('/api/v1/agency/billing?period=2026-11&pageSize=1&page=2')
      .set(agency.headers)
      .expect(200);
    expect(paged.body.items.map((c: { id: string }) => c.id)).toEqual([clients[1]]);
    expect(paged.body.totals.usage.MESSAGES_SENT).toBe(2300);

    const october = await t
      .http()
      .get('/api/v1/agency/billing?period=2026-10')
      .set(agency.headers)
      .expect(200);
    expect(october.body.totals.usage.MESSAGES_SENT).toBe(7);
    expect(october.body.totals.invoices).toEqual([
      { currency: 'INR', openCount: 0, openMinor: 0, paidCount: 1, paidMinor: 2000 },
    ]);
  });

  it('requires an agency, agency:manage and a valid period', async () => {
    const plain = await t.http().get('/api/v1/agency/billing').set(standard.headers).expect(403);
    expect(plain.body.error.code).toBe('AGENCY_REQUIRED');
    await t
      .http()
      .get('/api/v1/agency/billing')
      .set(asIn(analyst.accessToken, agency.organizationId))
      .expect(403);
    await t.http().get('/api/v1/agency/billing?period=2026-13').set(agency.headers).expect(400);
    await t.http().get('/api/v1/agency/billing').expect(401);
    const current = await t.http().get('/api/v1/agency/billing').set(agency.headers).expect(200);
    expect(current.body.period).toMatch(/^\d{4}-\d{2}$/);
    expect(current.body.total).toBe(2);
  });
});
