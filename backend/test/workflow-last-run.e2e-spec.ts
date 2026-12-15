import { TestApp, TestTenant } from './utils/test-app';

describe('Workflow list last run (e2e)', () => {
  const t = new TestApp();
  let owner: TestTenant;
  let other: TestTenant;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    owner = await t.createTenant({ email: 'last-run-owner@example.com' });
    other = await t.createTenant({ email: 'last-run-other@example.com' });
  });

  afterAll(async () => {
    await t.close();
  });

  const definition = {
    entryNodeId: 't',
    nodes: [
      { id: 't', type: 'trigger', config: { type: 'api' } },
      { id: 'e', type: 'end', config: {} },
    ],
    edges: [{ id: 'e1', from: 't', to: 'e' }],
  };

  async function create(tenant: TestTenant, name: string) {
    const res = await t
      .http()
      .post('/api/v1/automations')
      .set(tenant.headers)
      .send({ name, triggerType: 'api', definition })
      .expect(201);
    return {
      id: res.body.workflow.id as string,
      versionId: res.body.workflow.versions[0].id as string,
    };
  }

  const runs = (tenant: TestTenant, wf: { id: string; versionId: string }, startedAt: Date[]) =>
    t.prisma.workflowExecution.createMany({
      data: startedAt.map((at) => ({
        organizationId: tenant.organizationId,
        workflowId: wf.id,
        versionId: wf.versionId,
        status: 'COMPLETED' as const,
        triggerEvent: {},
        startedAt: at,
      })),
    });

  it('returns the latest run per workflow, however many newer runs other workflows have', async () => {
    const quiet = await create(owner, 'Quiet');
    const busy = await create(owner, 'Busy');
    const never = await create(owner, 'Never');
    const foreign = await create(other, 'Foreign');

    const old = new Date('2026-11-20T10:00:00Z');
    await runs(owner, quiet, [new Date('2026-11-19T10:00:00Z'), old]);
    // More newer runs than the old client side guess ever looked at.
    const base = Date.parse('2026-12-01T00:00:00Z');
    await runs(
      owner,
      busy,
      Array.from({ length: 250 }, (_, i) => new Date(base + i * 60_000)),
    );
    await runs(other, foreign, [new Date('2026-12-10T00:00:00Z')]);

    const res = await t
      .http()
      .get('/api/v1/automations?pageSize=50')
      .set(owner.headers)
      .expect(200);
    const byId = new Map(
      (res.body.items as Array<{ id: string; lastRunAt: string | null }>).map((w) => [
        w.id,
        w.lastRunAt,
      ]),
    );
    expect(byId.get(quiet.id)).toBe(old.toISOString());
    expect(byId.get(busy.id)).toBe(new Date(base + 249 * 60_000).toISOString());
    expect(byId.get(never.id)).toBeNull();
    expect(byId.has(foreign.id)).toBe(false);
  });

  it('returns an empty page without querying runs', async () => {
    const res = await t
      .http()
      .get('/api/v1/automations?status=ARCHIVED')
      .set(owner.headers)
      .expect(200);
    expect(res.body.items).toEqual([]);
  });
});
