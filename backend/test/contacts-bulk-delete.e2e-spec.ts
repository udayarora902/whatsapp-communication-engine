import { randomUUID } from 'node:crypto';
import { inviteMember } from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

describe('Contacts bulk delete (e2e)', () => {
  const t = new TestApp();
  let owner: TestTenant;
  let other: TestTenant;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    owner = await t.createTenant({ email: 'bulk-delete-owner@example.com' });
    other = await t.createTenant({ email: 'bulk-delete-other@example.com' });
  });

  afterAll(async () => {
    await t.close();
  });

  const make = (tenant: TestTenant, phone: string) =>
    t.prisma.contact.create({ data: { organizationId: tenant.organizationId, phoneE164: phone } });
  const bulkDelete = (headers: Record<string, string>, ids: unknown) =>
    t.http().post('/api/v1/contacts/bulk-delete').set(headers).send({ ids });

  it('deletes only live contacts of the caller organization, in one audited call', async () => {
    const a = await make(owner, '+919811000101');
    const b = await make(owner, '+919811000102');
    const kept = await make(owner, '+919811000103');
    const gone = await t.prisma.contact.create({
      data: {
        organizationId: owner.organizationId,
        phoneE164: '+919811000104',
        deletedAt: new Date(),
      },
    });
    const foreign = await make(other, '+919811000105');

    const res = await bulkDelete(owner.headers, [
      a.id,
      b.id,
      a.id,
      gone.id,
      foreign.id,
      randomUUID(),
    ]).expect(200);
    expect(res.body).toEqual({ requested: 5, deleted: 2 });

    const rows = await t.prisma.contact.findMany({
      where: { id: { in: [a.id, b.id, kept.id, foreign.id] } },
      select: { id: true, deletedAt: true },
    });
    const deleted = new Set(rows.filter((r) => r.deletedAt).map((r) => r.id));
    expect(deleted).toEqual(new Set([a.id, b.id]));

    const list = await t.http().get('/api/v1/contacts?pageSize=100').set(owner.headers).expect(200);
    const listed = (list.body.items as Array<{ id: string }>).map((c) => c.id);
    expect(listed).toContain(kept.id);
    expect(listed).not.toContain(a.id);

    const audit = await t.prisma.auditLog.findFirst({
      where: { organizationId: owner.organizationId, action: 'contact.bulk_deleted' },
    });
    expect(audit?.metadata).toMatchObject({ requested: 5, deleted: 2 });

    // A retry after a dropped connection deletes nothing more.
    await bulkDelete(owner.headers, [a.id, b.id]).expect(200, { requested: 2, deleted: 0 });
  });

  it('needs contacts:delete', async () => {
    const agent = await inviteMember(t, owner, 'bulk-delete-agent@example.com', 'support_agent');
    const c = await make(owner, '+919811000106');
    const res = await bulkDelete(agent.headers, [c.id]).expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    const row = await t.prisma.contact.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.deletedAt).toBeNull();
  });

  it('rejects empty, oversized and malformed id lists', async () => {
    await bulkDelete(owner.headers, []).expect(400);
    await bulkDelete(owner.headers, ['not-a-uuid']).expect(400);
    await bulkDelete(
      owner.headers,
      Array.from({ length: 1001 }, () => randomUUID()),
    ).expect(400);
    await bulkDelete(owner.headers, undefined).expect(400);
  });
});
