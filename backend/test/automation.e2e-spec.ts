import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { Job, Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { DomainEventPublisher } from '../src/common/events/domain-event.publisher';
import { EVENTS } from '../src/common/events/event-names';
import { QUEUES } from '../src/infra/queue/queue-names';
import { AutomationWorkerModule } from '../src/modules/automation/automation-worker.module';
import { AutomationStepProcessor } from '../src/modules/automation/processors/automation-step.processor';
import {
  calls,
  overrideAutomationDependencies,
  referenceDefinition,
} from '../src/modules/automation/testing/automation-fixtures';
import { signWebhookBody } from '../src/modules/automation/triggers/webhook-signature';
import { TestApp, TestTenant } from './utils/test-app';

describe('Automation (e2e)', () => {
  const t = new TestApp();
  let processor: AutomationStepProcessor;
  let queue: Queue;
  let closeWorker: () => Promise<void>;
  let server: Server;
  let httpHits: unknown[] = [];
  let tenant: TestTenant;
  let channelId: string;
  let serverUrl: string;

  const overrides = overrideAutomationDependencies;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        httpHits.push(JSON.parse(body || '{}'));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ ok: true, echoed: httpHits.length }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
    await t.init((b) => overrides(b));
    await t.resetDatabase();
    // The worker side is a separate module graph, built without starting BullMQ workers so the
    // test can feed jobs to the processor deterministically.
    const workerRef = await overrides(
      Test.createTestingModule({ imports: [AppModule, AutomationWorkerModule] }),
    ).compile();
    processor = workerRef.get(AutomationStepProcessor);
    queue = t.app.get<Queue>(getQueueToken(QUEUES.AUTOMATION));
    closeWorker = () => workerRef.close();
    await queue.obliterate({ force: true });
    tenant = await t.createTenant();
    channelId = (await t.createMockChannel(tenant.organizationId)).id;
  });

  afterAll(async () => {
    await closeWorker();
    await t.close();
    server.close();
  });

  // Drains queued jobs for one execution, running them in order regardless of delay.
  async function drain(executionId: string, max = 20): Promise<void> {
    for (let i = 0; i < max; i += 1) {
      const jobs = (await queue.getJobs(['waiting', 'delayed', 'prioritized'])).filter(
        (j): j is Job => !!j && (j.data as { executionId: string }).executionId === executionId,
      );
      if (jobs.length === 0) return;
      jobs.sort((a, b) => a.data.sequence - b.data.sequence);
      const job = jobs[0];
      await job.remove();
      await processor.process(job);
    }
  }

  const definition = (trigger: Record<string, unknown>) =>
    referenceDefinition(channelId, serverUrl, trigger);

  async function createAndPublish(triggerType: string, trigger: Record<string, unknown>) {
    const created = await t
      .http()
      .post('/api/v1/automations')
      .set(tenant.headers)
      .send({ name: `wf ${triggerType}`, triggerType, definition: definition(trigger) })
      .expect(201);
    const wf = created.body.workflow;
    await t
      .http()
      .post(`/api/v1/automations/${wf.id}/versions/${wf.versions[0].id}/publish`)
      .set(tenant.headers)
      .expect(200);
    return { id: wf.id as string, secret: created.body.webhookSecret as string | undefined };
  }

  const contact = (city: string, phone: string) =>
    t.prisma.contact.create({
      data: {
        organizationId: tenant.organizationId,
        phoneE164: phone,
        firstName: 'Asha',
        attributes: { city },
      },
    });

  let workflowId: string;

  it('validate endpoint rejects broken definitions', async () => {
    const res = await t
      .http()
      .post('/api/v1/automations/validate')
      .set(tenant.headers)
      .send({
        definition: { entryNodeId: 'x', nodes: [{ id: 'x', type: 'end', config: {} }], edges: [] },
      })
      .expect(200);
    expect(res.body.valid).toBe(false);
    expect(res.body.errors[0].code).toBe('ENTRY_NOT_TRIGGER');
    await t
      .http()
      .post('/api/v1/automations')
      .set(tenant.headers)
      .send({
        name: 'bad',
        triggerType: 'contact.created',
        definition: { entryNodeId: 'x', nodes: [], edges: [] },
      })
      .expect(422);
  });

  it('runs a contact.created workflow end to end', async () => {
    workflowId = (await createAndPublish('contact.created', { type: 'contact.created' })).id;
    const c = await contact('Mumbai', '+919800000001');
    t.app
      .get(DomainEventPublisher)
      .publish(EVENTS.CONTACT_CREATED, tenant.organizationId, { contactId: c.id });
    await new Promise((r) => setTimeout(r, 300));
    const execution = await t.prisma.workflowExecution.findFirstOrThrow({
      where: { workflowId, contactId: c.id },
    });
    expect(await queue.getJob(`execution:${execution.id}:step-1`)).toBeDefined();
    await drain(execution.id);
    const done = await t.prisma.workflowExecution.findUniqueOrThrow({
      where: { id: execution.id },
      include: { steps: { orderBy: { sequence: 'asc' } } },
    });
    expect(done.status).toBe('COMPLETED');
    expect(done.steps.map((s) => s.nodeId)).toEqual(['t', 'c', 'm', 'w', 'h', 'e']);
    expect(calls.messages[0]).toMatchObject({
      text: 'Hi Asha',
      executionId: execution.id,
      idempotencyKey: `execution:${execution.id}:step:3`,
    });
    expect(httpHits[0]).toEqual({ id: c.id });
    expect((done.context as { crm: { status: number } }).crm.status).toBe(200);

    // A second delivery of the same event inside the dedupe window is skipped.
    t.app
      .get(DomainEventPublisher)
      .publish(EVENTS.CONTACT_CREATED, tenant.organizationId, { contactId: c.id });
    await new Promise((r) => setTimeout(r, 300));
    expect(await t.prisma.workflowExecution.count({ where: { workflowId, contactId: c.id } })).toBe(
      1,
    );
  });

  it('takes the false branch and can be cancelled mid wait', async () => {
    const c = await contact('Delhi', '+919800000002');
    t.app
      .get(DomainEventPublisher)
      .publish(EVENTS.CONTACT_CREATED, tenant.organizationId, { contactId: c.id });
    await new Promise((r) => setTimeout(r, 300));
    const execution = await t.prisma.workflowExecution.findFirstOrThrow({
      where: { workflowId, contactId: c.id },
    });
    for (let i = 1; i <= 4; i += 1) {
      const job = await queue.getJob(`execution:${execution.id}:step-${i}`);
      await job!.remove();
      await processor.process(job!);
    }
    expect(calls.tagsAdded).toContainEqual([tenant.organizationId, c.id, 'non-mumbai']);
    const waiting = await t.prisma.workflowExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(waiting.status).toBe('WAITING');
    await t
      .http()
      .post(`/api/v1/automations/executions/${execution.id}/cancel`)
      .set(tenant.headers)
      .expect(200);
    const hitsBefore = httpHits.length;
    expect(
      await processor.process({
        data: { executionId: execution.id, nodeId: 'h', sequence: 5 },
        name: 'step',
      } as Job),
    ).toBe('skipped');
    expect(httpHits.length).toBe(hitsBefore);
    const detail = await t
      .http()
      .get(`/api/v1/automations/executions/${execution.id}`)
      .set(tenant.headers)
      .expect(200);
    expect(detail.body.status).toBe('CANCELLED');
    expect(detail.body.steps).toHaveLength(4);
    const listed = await t
      .http()
      .get(`/api/v1/automations/executions?workflowId=${workflowId}&contactId=${c.id}`)
      .set(tenant.headers)
      .expect(200);
    expect(listed.body.items.map((e: { id: string }) => e.id)).toEqual([execution.id]);
  });

  it('supports manual api triggers and signed webhooks', async () => {
    const api = await createAndPublish('api', { type: 'api' });
    const c = await contact('Mumbai', '+919800000003');
    const res = await t
      .http()
      .post(`/api/v1/automations/${api.id}/trigger`)
      .set(tenant.headers)
      .send({ contactId: c.id, payload: { source: 'test' } })
      .expect(202);
    expect(res.body.id).toBeDefined();

    const hook = await createAndPublish('webhook', { type: 'webhook' });
    const body = JSON.stringify({ contactId: c.id, orderId: 'o-1' });
    await t
      .http()
      .post(`/api/v1/automations/webhooks/${hook.id}`)
      .set('content-type', 'application/json')
      .set('x-signature', 'deadbeef')
      .send(body)
      .expect(401);
    const ok = await t
      .http()
      .post(`/api/v1/automations/webhooks/${hook.id}`)
      .set('content-type', 'application/json')
      .set('x-signature', signWebhookBody(hook.secret!, body))
      .send(body)
      .expect(202);
    expect(ok.body.executionId).toBeDefined();
    await t
      .http()
      .post(`/api/v1/automations/webhooks/${hook.id}?token=${hook.secret}`)
      .send({ contactId: c.id })
      .expect(202);
  });

  it('isolates tenants and scopes API keys', async () => {
    const other = await t.createTenant();
    await t.http().get(`/api/v1/automations/${workflowId}`).set(other.headers).expect(404);
    const key = await t
      .http()
      .post('/api/v1/api-keys')
      .set(tenant.headers)
      .send({ name: 'ro', scopes: ['automations:read'] })
      .expect(201);
    const list = await t
      .http()
      .get('/api/v1/automations')
      .set('x-api-key', key.body.secret)
      .expect(200);
    expect(list.body.total).toBeGreaterThan(0);
    const wf = await t
      .http()
      .get(`/api/v1/automations/${workflowId}`)
      .set(tenant.headers)
      .expect(200);
    await t
      .http()
      .post(`/api/v1/automations/${workflowId}/versions/${wf.body.versions[0].id}/publish`)
      .set('x-api-key', key.body.secret)
      .expect(403);
  });

  it('pauses, resumes and audits state changes', async () => {
    await t.http().post(`/api/v1/automations/${workflowId}/pause`).set(tenant.headers).expect(200);
    await t.http().post(`/api/v1/automations/${workflowId}/resume`).set(tenant.headers).expect(200);
    const actions = await t.prisma.auditLog.findMany({
      where: { resourceId: workflowId },
      select: { action: true },
    });
    expect(actions.map((a) => a.action)).toEqual(
      expect.arrayContaining(['workflow.published', 'workflow.paused', 'workflow.resumed']),
    );
  });
});
