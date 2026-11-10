import { PrismaClient } from '@prisma/client';
import { runWithTenant } from '../src/infra/tenancy/tenant-context';
import type { TestApp, TestTenant } from './utils/test-app';

// Superusers and the schema owner bypass row level security in a local setup, so this suite runs
// the application as a dedicated role without BYPASSRLS, the way a production app role connects.
const APP_ROLE = 'whatsapp_communication_engine_rls_tester';

function withUser(url: string, user: string): string {
  const parsed = new URL(url);
  parsed.username = user;
  parsed.password = '';
  return parsed.toString();
}

async function prepareDatabase(ownerUrl: string): Promise<void> {
  const owner = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
  try {
    await owner.$executeRawUnsafe(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
        CREATE ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOBYPASSRLS;
      END IF;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$`);
    await owner.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`);
    await owner.$executeRawUnsafe(`GRANT ALL ON ALL TABLES IN SCHEMA public TO ${APP_ROLE}`);
    await owner.$executeRawUnsafe(`GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE}`);
    const tables = await owner.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    const names = tables.map((r) => `"public"."${r.tablename}"`).join(', ');
    await owner.$executeRawUnsafe(`TRUNCATE TABLE ${names} RESTART IDENTITY CASCADE`);
  } finally {
    await owner.$disconnect();
  }
}

describe('Row level security (e2e)', () => {
  let t: TestApp;
  let a: TestTenant;
  let b: TestTenant;
  const ownerUrl = process.env.DATABASE_URL as string;

  beforeAll(async () => {
    await prepareDatabase(ownerUrl);
    process.env.DATABASE_URL = withUser(ownerUrl, APP_ROLE);
    process.env.RLS_ENABLED = 'true';
    // Imported after the environment is set because configuration is read when AppModule loads.
    const { TestApp: App } = await import('./utils/test-app');
    t = await new App().init();
    await t.redis.deleteByPattern(`${t.redis.keyPrefix}:*`);
    a = await t.createTenant({ organizationName: 'Tenant A' });
    b = await t.createTenant({ organizationName: 'Tenant B' });
  });

  afterAll(async () => {
    await t?.close();
    process.env.DATABASE_URL = ownerUrl;
    delete process.env.RLS_ENABLED;
  });

  it('runs with RLS enabled and forced on tenant tables', async () => {
    expect(t.prisma.rlsEnabled).toBe(true);
    const flags = await t.prisma.$queryRaw<Array<{ rls: boolean; forced: boolean; who: string }>>`
      SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS forced, current_user AS who
      FROM pg_class c WHERE c.relname = 'contacts'`;
    expect(flags[0]).toEqual({ rls: true, forced: true, who: APP_ROLE });
  });

  it('keeps the whole auth and tenant flow working through HTTP', async () => {
    const login = await t
      .http()
      .post('/api/v1/auth/login')
      .send({
        email: (await t.prisma.user.findUniqueOrThrow({ where: { id: a.userId } })).email,
        password: 'super-secret-password-1',
      })
      .expect(200);
    expect(login.body.organizations).toHaveLength(1);
    await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: login.body.tokens.refreshToken })
      .expect(200);

    const roles = await t.http().get('/api/v1/roles').set(a.headers).expect(200);
    expect(
      roles.body.every((r: { organizationId: string }) => r.organizationId === a.organizationId),
    ).toBe(true);
    await t
      .http()
      .get('/api/v1/roles')
      .set({ ...a.headers, 'x-organization-id': b.organizationId })
      .expect(403);

    await t
      .http()
      .post('/api/v1/contacts')
      .set(a.headers)
      .send({ phone: '+919800000001', firstName: 'A' })
      .expect(201);
    await t
      .http()
      .post('/api/v1/contacts')
      .set(b.headers)
      .send({ phone: '+919800000002', firstName: 'B' })
      .expect(201);
    const listA = await t.http().get('/api/v1/contacts').set(a.headers).expect(200);
    expect(listA.body.items.map((c: { firstName: string }) => c.firstName)).toEqual(['A']);

    const key = await t
      .http()
      .post('/api/v1/api-keys')
      .set(b.headers)
      .send({ name: 'k', scopes: ['contacts:read'] })
      .expect(201);
    const viaKey = await t
      .http()
      .get('/api/v1/contacts')
      .set('x-api-key', key.body.secret)
      .expect(200);
    expect(viaKey.body.items.map((c: { firstName: string }) => c.firstName)).toEqual(['B']);
  });

  it('hides other tenants from raw and unfiltered queries inside a tenant context', async () => {
    const everything = await t.prisma.contact.count();
    expect(everything).toBe(2);

    const raw = await runWithTenant(
      a.organizationId,
      async () =>
        t.prisma.$queryRaw<
          Array<{ organizationId: string }>
        >`SELECT "organizationId" FROM contacts`,
    );
    expect(raw).toEqual([{ organizationId: a.organizationId }]);

    const unfiltered = await runWithTenant(a.organizationId, async () =>
      t.prisma.contact.findMany(),
    );
    expect(unfiltered.map((c) => c.organizationId)).toEqual([a.organizationId]);

    const explicitB = await runWithTenant(a.organizationId, async () =>
      t.prisma.contact.count({ where: { organizationId: b.organizationId } }),
    );
    expect(explicitB).toBe(0);

    const inTransaction = await runWithTenant(a.organizationId, async () =>
      t.prisma.runInTransaction(async (tx) => ({
        contacts: await tx.contact.count(),
        roles: await tx.$queryRaw<
          Array<{ n: number }>
        >`SELECT count(DISTINCT "organizationId")::int AS n FROM roles`,
      })),
    );
    expect(inTransaction).toEqual({ contacts: 1, roles: [{ n: 1 }] });

    const batched = await runWithTenant(b.organizationId, async () =>
      t.prisma.$transaction([t.prisma.contact.count(), t.prisma.apiKey.count()]),
    );
    expect(batched).toEqual([1, 1]);
  });

  it('refuses writes that target another tenant', async () => {
    await expect(
      runWithTenant(a.organizationId, async () =>
        t.prisma.contact.create({
          data: { organizationId: b.organizationId, phoneE164: '+919800000003' },
        }),
      ),
    ).rejects.toThrow(/row-level security/);
    const updated = await runWithTenant(a.organizationId, async () =>
      t.prisma.contact.updateMany({
        where: { organizationId: b.organizationId },
        data: { firstName: 'X' },
      }),
    );
    expect(updated.count).toBe(0);
    expect(await t.prisma.contact.count({ where: { firstName: 'X' } })).toBe(0);
  });
});
