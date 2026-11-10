import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Job, Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { QUEUES } from '../src/infra/queue/queue-names';
import { AiAgentRunnerService } from '../src/modules/ai-agents/ai-agent-runner.service';
import { AiAgentsWorkerModule } from '../src/modules/ai-agents/ai-agents-worker.module';
import { AiInboundHandlingInput } from '../src/modules/ai-agents/ai-agents.contracts';
import { AiRunProcessor } from '../src/modules/ai-agents/runner/ai-run.processor';
import { KnowledgeIndexingService } from '../src/modules/knowledge-base/indexing/knowledge-indexing.service';
import {
  addInboundMessage,
  createInboundRows,
  handovers,
  sent,
  withFakes,
} from './ai-agents.harness';
import { TestApp, TestTenant } from './utils/test-app';

// Cost, safety and audit controls layered on the AI agent runner.
describe('AI agent controls (e2e)', () => {
  const t = new TestApp();
  let workerRef: TestingModule;
  let processor: AiRunProcessor;
  let queue: Queue<AiInboundHandlingInput>;
  let tenant: TestTenant;
  let channelId: string;
  let agentId: string;
  let playgroundRunId: string;

  beforeAll(async () => {
    await t.init(withFakes);
    await t.resetDatabase();
    workerRef = await withFakes(
      Test.createTestingModule({ imports: [AppModule, AiAgentsWorkerModule] }),
    ).compile();
    processor = workerRef.get(AiRunProcessor);
    queue = t.app.get<Queue<AiInboundHandlingInput>>(getQueueToken(QUEUES.AI));
    await queue.obliterate({ force: true });
    tenant = await t.createTenant();
    channelId = (await t.createMockChannel(tenant.organizationId)).id;
    const source = await t
      .http()
      .post('/api/v1/knowledge/sources')
      .set(tenant.headers)
      .send({
        name: 'Returns Policy',
        type: 'TEXT',
        content: 'Unworn shoes can be returned within 30 days.',
      })
      .expect(201);
    await t.app
      .get(KnowledgeIndexingService)
      .indexSource({ organizationId: tenant.organizationId, sourceId: source.body.id });
    const agent = await t
      .http()
      .post('/api/v1/ai-agents')
      .set(tenant.headers)
      .send({
        name: 'Guarded Bot',
        provider: 'mock',
        instructions: 'Help with returns.',
        knowledgeSourceIds: [source.body.id],
      })
      .expect(201);
    agentId = agent.body.id;
    await t.http().post(`/api/v1/ai-agents/${agentId}/activate`).set(tenant.headers).expect(200);
  });

  afterAll(async () => {
    await workerRef.close();
    await t.close();
  });

  const agentUrl = (suffix = '') => `/api/v1/ai-agents/${agentId}${suffix}`;

  async function handle(ids: { conversationId: string; messageId: string }) {
    await t.app
      .get(AiAgentRunnerService)
      .enqueueInboundHandling({ organizationId: tenant.organizationId, agentId, ...ids });
    const job = await queue.getJob(`ai:${ids.conversationId}:${ids.messageId}`);
    return processor.process(job as Job<AiInboundHandlingInput>);
  }

  const inbound = (body: string) =>
    createInboundRows(t.prisma, {
      organizationId: tenant.organizationId,
      channelId,
      agentId,
      body,
    });

  it('returns a full run for audit with retrieved chunks and source names', async () => {
    const test = await t
      .http()
      .post(agentUrl('/test'))
      .set(tenant.headers)
      .send({ messages: [{ role: 'user', content: 'Can unworn shoes be returned?' }] })
      .expect(200);
    playgroundRunId = test.body.runId;
    expect(test.body.pricingEstimated).toBe(false);
    const run = await t
      .http()
      .get(agentUrl(`/runs/${playgroundRunId}`))
      .set(tenant.headers)
      .expect(200);
    expect(run.body).toMatchObject({ id: playgroundRunId, status: 'COMPLETED', agentId });
    expect(typeof run.body.costMicros).toBe('number');
    expect(run.body.pricing).toEqual({ known: true, estimated: false });
    expect(Array.isArray(run.body.toolCalls)).toBe(true);
    expect(run.body.retrievedChunks[0]).toMatchObject({
      sourceName: 'Returns Policy',
      missing: false,
    });
    expect(run.body.retrievedChunks[0].content).toContain('Unworn shoes');

    const other = await t.createTenant();
    await t
      .http()
      .get(agentUrl(`/runs/${playgroundRunId}`))
      .set(other.headers)
      .expect(404);
    await t
      .http()
      .get(agentUrl('/runs/00000000-0000-4000-8000-000000000000'))
      .set(tenant.headers)
      .expect(404);
  });

  it('records feedback in the audit log and summarizes it', async () => {
    await t
      .http()
      .post(agentUrl('/feedback'))
      .set(tenant.headers)
      .send({ runId: playgroundRunId, rating: 'up', comment: 'Accurate and short' })
      .expect(201);
    await t
      .http()
      .post(agentUrl('/feedback'))
      .set(tenant.headers)
      .send({ runId: playgroundRunId, rating: 'down' })
      .expect(201);
    await t
      .http()
      .post(agentUrl('/feedback'))
      .set(tenant.headers)
      .send({ runId: playgroundRunId, rating: 'meh' })
      .expect(400);
    await t
      .http()
      .post(agentUrl('/feedback'))
      .set(tenant.headers)
      .send({ runId: '00000000-0000-4000-8000-000000000000', rating: 'up' })
      .expect(404);
    const summary = await t.http().get(agentUrl('/feedback')).set(tenant.headers).expect(200);
    expect(summary.body).toMatchObject({ up: 1, down: 1, total: 2, positiveRate: 0.5 });
    expect(summary.body.recent.map((r: { rating: string }) => r.rating).sort()).toEqual([
      'down',
      'up',
    ]);
    expect(summary.body.recent.find((r: { rating: string }) => r.rating === 'up').comment).toBe(
      'Accurate and short',
    );
    const audit = await t.prisma.auditLog.findMany({
      where: { organizationId: tenant.organizationId, action: 'ai_run.feedback' },
    });
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({ resourceType: 'ai_run', resourceId: playgroundRunId });
  });

  it('redacts PII before the model sees it and rate limits replies per conversation', async () => {
    await t
      .http()
      .patch(agentUrl())
      .set(tenant.headers)
      .send({ settings: { redactPii: true } })
      .expect(200);
    const ids = await inbound('Reach me at priya@example.com or +91 98765 43210 about shoes');
    expect((await handle(ids)).status).toBe('COMPLETED');
    const reply = sent[sent.length - 1].text ?? '';
    expect(reply).toContain('[email]');
    expect(reply).toContain('[phone]');
    expect(reply).not.toContain('priya@example.com');
    expect(reply).not.toContain('<customer_message>');

    const contactId = (
      await t.prisma.conversation.findUniqueOrThrow({ where: { id: ids.conversationId } })
    ).contactId;
    const second = await addInboundMessage(t.prisma, {
      organizationId: tenant.organizationId,
      channelId,
      conversationId: ids.conversationId,
      contactId,
      body: 'Are you there?',
    });
    const outcome = await handle({ conversationId: ids.conversationId, messageId: second.id });
    expect(outcome.status).toBe('deferred');
    expect(outcome.status === 'deferred' && outcome.retryAfterMs).toBeGreaterThan(0);
  });

  it('escalates to a human without calling the model when the monthly budget is spent', async () => {
    await t
      .http()
      .patch(agentUrl())
      .set(tenant.headers)
      .send({ settings: { monthlyBudgetMicros: 0 } })
      .expect(200);
    const ids = await inbound('Do you sell sandals?');
    expect((await handle(ids)).status).toBe('ESCALATED');
    const run = await t.prisma.aiRun.findFirstOrThrow({
      where: { conversationId: ids.conversationId },
    });
    expect(run.outcome).toBe('escalated:budget_exhausted');
    expect(run.inputTokens).toBe(0);
    expect(handovers.find((h) => h.conversationId === ids.conversationId)?.reason).toBe(
      'AI escalation: budget_exhausted',
    );
    const usage = await t.prisma.usageLedgerEntry.count({ where: { referenceId: run.id } });
    expect(usage).toBe(0);
    const blocked = await t
      .http()
      .post(agentUrl('/test'))
      .set(tenant.headers)
      .send({ messages: [{ role: 'user', content: 'hello' }] })
      .expect(402);
    expect(blocked.body.error.code).toBe('AI_BUDGET_EXHAUSTED');
  });
});
