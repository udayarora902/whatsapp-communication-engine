import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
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
import { createInboundRows, handovers, sent, withFakes } from './ai-agents.harness';
import { TestApp, TestTenant } from './utils/test-app';

describe('AI agents (e2e)', () => {
  const t = new TestApp();
  let workerRef: TestingModule;
  let processor: AiRunProcessor;
  let queue: Queue<AiInboundHandlingInput>;
  let tenant: TestTenant;
  let channelId: string;
  let agentId: string;
  let server: Server;
  let serverUrl: string;
  const orderHits: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      orderHits.push(req.url ?? '');
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ orderId: req.url?.split('/').pop(), status: 'shipped' }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await t.init(withFakes);
    await t.resetDatabase();
    // Compiled without init so no BullMQ worker consumes jobs behind the test's back.
    workerRef = await withFakes(
      Test.createTestingModule({ imports: [AppModule, AiAgentsWorkerModule] }),
    ).compile();
    processor = workerRef.get(AiRunProcessor);
    queue = t.app.get<Queue<AiInboundHandlingInput>>(getQueueToken(QUEUES.AI));
    await queue.obliterate({ force: true });
    tenant = await t.createTenant();
    channelId = (await t.createMockChannel(tenant.organizationId)).id;
  });

  afterAll(async () => {
    await workerRef.close();
    await t.close();
    server.close();
  });

  const inbound = (body: string) =>
    createInboundRows(t.prisma, {
      organizationId: tenant.organizationId,
      channelId,
      agentId,
      body,
    });

  async function handle(ids: { conversationId: string; messageId: string }) {
    await t.app
      .get(AiAgentRunnerService)
      .enqueueInboundHandling({ organizationId: tenant.organizationId, agentId, ...ids });
    const job = await queue.getJob(`ai:${ids.conversationId}:${ids.messageId}`);
    expect(job).toBeDefined();
    return processor.process(job as Job<AiInboundHandlingInput>);
  }

  it('creates an agent with a knowledge source and answers in the playground', async () => {
    const source = await t
      .http()
      .post('/api/v1/knowledge/sources')
      .set(tenant.headers)
      .send({
        name: 'Returns Policy',
        type: 'TEXT',
        content: 'You can return unworn shoes within 30 days for a full refund.',
      })
      .expect(201);
    await t.app
      .get(KnowledgeIndexingService)
      .indexSource({ organizationId: tenant.organizationId, sourceId: source.body.id });

    const created = await t
      .http()
      .post('/api/v1/ai-agents')
      .set(tenant.headers)
      .send({
        name: 'Support Bot',
        provider: 'mock',
        instructions: 'Help customers with orders and returns.',
        knowledgeSourceIds: [source.body.id],
        responseRules: { maxMessageLength: 500 },
        escalationRules: { keywords: ['lawyer'] },
      })
      .expect(201);
    agentId = created.body.id;
    expect(created.body.model).toBe('mock-v1');
    expect(created.body.status).toBe('DRAFT');

    const test = await t
      .http()
      .post(`/api/v1/ai-agents/${agentId}/test`)
      .set(tenant.headers)
      .send({ messages: [{ role: 'user', content: 'Can I return unworn shoes for a refund?' }] })
      .expect(200);
    expect(test.body.reply).toContain('Returns Policy');
    expect(test.body.retrievedChunks[0].sourceName).toBe('Returns Policy');
    const playgroundRun = await t.prisma.aiRun.findUniqueOrThrow({
      where: { id: test.body.runId },
    });
    expect(playgroundRun.conversationId).toBeNull();
    expect(playgroundRun.status).toBe('COMPLETED');

    await t
      .http()
      .post('/api/v1/ai-agents')
      .set(tenant.headers)
      .send({
        name: 'Bad',
        provider: 'mock',
        instructions: 'x',
        knowledgeSourceIds: ['00000000-0000-4000-8000-000000000000'],
      })
      .expect(422);
    await t.http().post(`/api/v1/ai-agents/${agentId}/activate`).set(tenant.headers).expect(200);
  });

  it('replies to an inbound message through messaging and records the run', async () => {
    const ids = await inbound('What is your return policy for shoes?');
    const outcome = await handle(ids);
    expect(outcome.status).toBe('COMPLETED');
    const send = sent[sent.length - 1];
    expect(send).toMatchObject({
      type: 'TEXT',
      senderType: 'AI_AGENT',
      conversationId: ids.conversationId,
      channelId,
    });
    expect(send.text).toContain('Returns Policy');
    const run = await t.prisma.aiRun.findFirstOrThrow({
      where: { conversationId: ids.conversationId },
    });
    expect(run.status).toBe('COMPLETED');
    expect(run.inputTokens).toBeGreaterThan(0);
    expect(run.outputTokens).toBeGreaterThan(0);
    expect(run.retrievedChunkIds.length).toBeGreaterThan(0);
    expect(send.idempotencyKey).toBe(`ai:${run.id}`);
    const again = await handle(ids);
    expect(again).toEqual({ status: 'skipped', reason: 'already_processed' });
  });

  it('escalates when the customer asks for a human', async () => {
    const ids = await inbound('Please let me talk to a human');
    const outcome = await handle(ids);
    expect(outcome.status).toBe('ESCALATED');
    expect(handovers.some((h) => h.conversationId === ids.conversationId)).toBe(true);
    expect(sent[sent.length - 1].text).not.toContain('ESCALATE');
    const run = await t.prisma.aiRun.findFirstOrThrow({
      where: { conversationId: ids.conversationId },
    });
    expect(run.status).toBe('ESCALATED');
  });

  it('escalates on configured keywords without calling the model', async () => {
    const ids = await inbound('I will call my lawyer');
    const outcome = await handle(ids);
    expect(outcome.status).toBe('ESCALATED');
    const run = await t.prisma.aiRun.findFirstOrThrow({
      where: { conversationId: ids.conversationId },
    });
    expect(run.outcome).toBe('escalated:keyword');
    expect(run.inputTokens).toBe(0);
  });

  it('executes fetch_order against a configured endpoint and logs the tool call', async () => {
    await t
      .http()
      .post(`/api/v1/ai-agents/${agentId}/tools`)
      .set(tenant.headers)
      .send({
        toolKey: 'fetch_order',
        config: { urlTemplate: `${serverUrl}/orders/{{orderId}}`, allowPrivateTargets: true },
      })
      .expect(201);
    const ids = await inbound('Where is my order 4521?');
    const outcome = await handle(ids);
    expect(outcome.status).toBe('COMPLETED');
    expect(orderHits).toContain('/orders/4521');
    const run = await t.prisma.aiRun.findFirstOrThrow({
      where: { conversationId: ids.conversationId },
    });
    const calls = run.toolCalls as Array<{
      name: string;
      ok: boolean;
      input: { orderId: string };
      durationMs: number;
    }>;
    expect(calls[0]).toMatchObject({ name: 'fetch_order', ok: true, input: { orderId: '4521' } });
    expect(sent[sent.length - 1].text).toContain('shipped');
  });

  it('refuses a tool call when the tool row lacks the required permission', async () => {
    const tool = await t
      .http()
      .post(`/api/v1/ai-agents/${agentId}/tools`)
      .set(tenant.headers)
      .send({ toolKey: 'get_contact', permissions: [] })
      .expect(201);
    expect(tool.body.permissions).toEqual([]);
    const ids = await inbound('Show my contact details');
    await handle(ids);
    const run = await t.prisma.aiRun.findFirstOrThrow({
      where: { conversationId: ids.conversationId },
    });
    const calls = run.toolCalls as Array<{ name: string; ok: boolean; error?: string }>;
    expect(calls[0]).toMatchObject({ name: 'get_contact', ok: false, error: 'PERMISSION_DENIED' });

    await t
      .http()
      .patch(`/api/v1/ai-agents/${agentId}/tools/${tool.body.id}`)
      .set(tenant.headers)
      .send({ permissions: ['contacts:read'] })
      .expect(200);
    const second = await inbound('Show my contact details again');
    await handle(second);
    const run2 = await t.prisma.aiRun.findFirstOrThrow({
      where: { conversationId: second.conversationId },
    });
    expect((run2.toolCalls as Array<{ ok: boolean; output: string }>)[0]).toMatchObject({
      ok: true,
    });
    expect((run2.toolCalls as Array<{ output: string }>)[0].output).toContain('Priya');
  });

  it('lists runs, reports metrics, and skips paused agents', async () => {
    const runs = await t
      .http()
      .get(`/api/v1/ai-agents/${agentId}/runs?pageSize=50`)
      .set(tenant.headers)
      .expect(200);
    expect(runs.body.total).toBeGreaterThanOrEqual(6);
    expect(typeof runs.body.items[0].costMicros).toBe('number');
    const metrics = await t
      .http()
      .get(`/api/v1/ai-agents/${agentId}/metrics`)
      .set(tenant.headers)
      .expect(200);
    expect(metrics.body.byStatus.ESCALATED).toBeGreaterThanOrEqual(2);
    expect(metrics.body.inputTokens).toBeGreaterThan(0);

    await t.http().post(`/api/v1/ai-agents/${agentId}/pause`).set(tenant.headers).expect(200);
    const ids = await inbound('Hello there');
    expect(await handle(ids)).toEqual({ status: 'skipped', reason: 'agent_not_active' });
    await t.http().post(`/api/v1/ai-agents/${agentId}/activate`).set(tenant.headers).expect(200);
  });

  it('isolates tenants and blocks API keys', async () => {
    const other = await t.createTenant();
    await t.http().get(`/api/v1/ai-agents/${agentId}`).set(other.headers).expect(404);
    await t
      .http()
      .post(`/api/v1/ai-agents/${agentId}/test`)
      .set(other.headers)
      .send({ messages: [{ role: 'user', content: 'hi' }] })
      .expect(404);
    const key = await t
      .http()
      .post('/api/v1/api-keys')
      .set(tenant.headers)
      .send({ name: 'ci', scopes: ['contacts:read'] })
      .expect(201);
    const res = await t
      .http()
      .get('/api/v1/ai-agents')
      .set('x-api-key', key.body.secret)
      .expect(403);
    expect(res.body.error.code).toBe('API_KEY_NOT_ALLOWED');
    await t.http().get('/api/v1/knowledge/sources').set('x-api-key', key.body.secret).expect(403);
  });
});
