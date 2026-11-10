import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Job, Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { QUEUES } from '../src/infra/queue/queue-names';
import {
  DOCX_MIME_TYPE,
  PDF_MIME_TYPE,
} from '../src/modules/knowledge-base/indexing/document-extractor';
import { KnowledgeIndexProcessor } from '../src/modules/knowledge-base/indexing/knowledge-index.processor';
import { KnowledgeIndexJobData } from '../src/modules/knowledge-base/knowledge-base.contracts';
import { KnowledgeBaseWorkerModule } from '../src/modules/knowledge-base/knowledge-base-worker.module';
import { TestApp, TestTenant } from './utils/test-app';

const FIXTURES = join(__dirname, '../src/modules/knowledge-base/indexing/__fixtures__');
const fixture = (name: string) => readFileSync(join(FIXTURES, name));

const RETURNS_TEXT = [
  'Returns policy. Customers can return unworn shoes within 30 days of delivery for a full refund.',
  'Refunds are issued to the original payment method within five business days after the return is received.',
].join('\n\n');

describe('Knowledge base (e2e)', () => {
  const t = new TestApp();
  let workerRef: TestingModule;
  let processor: KnowledgeIndexProcessor;
  let queue: Queue<KnowledgeIndexJobData>;
  let tenant: TestTenant;

  // Workers are not started because the worker module is compiled but never initialised, so
  // the test drives the processor directly.
  async function index(sourceId: string): Promise<void> {
    await processor.process({
      id: sourceId,
      data: { organizationId: tenant.organizationId, sourceId },
    } as Job<KnowledgeIndexJobData>);
  }

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    workerRef = await Test.createTestingModule({
      imports: [AppModule, KnowledgeBaseWorkerModule],
    }).compile();
    processor = workerRef.get(KnowledgeIndexProcessor);
    queue = t.app.get<Queue<KnowledgeIndexJobData>>(getQueueToken(QUEUES.KNOWLEDGE_INDEX));
    await queue.obliterate({ force: true });
    tenant = await t.createTenant();
  });

  afterAll(async () => {
    await workerRef.close();
    await t.close();
  });

  it('creates, indexes, searches, reindexes and deletes a TEXT source', async () => {
    const created = await t
      .http()
      .post('/api/v1/knowledge/sources')
      .set(tenant.headers)
      .send({ name: 'Returns Policy', type: 'TEXT', content: RETURNS_TEXT })
      .expect(201);
    expect(created.body.status).toBe('PENDING');
    const job = await queue.getJob(created.body.id);
    expect(job?.data).toEqual({ organizationId: tenant.organizationId, sourceId: created.body.id });

    const hours = await t
      .http()
      .post('/api/v1/knowledge/sources')
      .set(tenant.headers)
      .send({
        name: 'Store Hours',
        type: 'FAQ',
        faq: [{ question: 'When are you open?', answer: 'We open at nine on weekdays.' }],
      })
      .expect(201);

    await index(created.body.id);
    await index(hours.body.id);

    const detail = await t
      .http()
      .get(`/api/v1/knowledge/sources/${created.body.id}`)
      .set(tenant.headers)
      .expect(200);
    expect(detail.body.status).toBe('READY');
    expect(detail.body.chunkCount).toBeGreaterThan(0);
    expect(detail.body.chunkPreview[0].content).toContain('Returns policy');
    const chunks = await t.prisma.knowledgeChunk.findMany({ where: { sourceId: created.body.id } });
    expect(chunks.length).toBe(detail.body.chunkCount);
    expect(chunks[0].embedding).toHaveLength(64);

    const search = await t
      .http()
      .post('/api/v1/knowledge/sources/search')
      .set(tenant.headers)
      .send({
        query: 'Customers can return unworn shoes within 30 days of delivery for a full refund.',
        topK: 3,
      })
      .expect(200);
    expect(search.body.items[0].sourceName).toBe('Returns Policy');
    expect(search.body.items).toHaveLength(2);
    expect(search.body.items[0].score).toBeGreaterThan(0.5);
    expect(search.body.items[0].score).toBeGreaterThan(search.body.items[1].score);

    const listed = await t
      .http()
      .get('/api/v1/knowledge/sources?status=READY')
      .set(tenant.headers)
      .expect(200);
    expect(listed.body.total).toBe(2);

    await t
      .http()
      .post(`/api/v1/knowledge/sources/${created.body.id}/reindex`)
      .set(tenant.headers)
      .expect(200);
    expect(
      (await t.prisma.knowledgeSource.findUnique({ where: { id: created.body.id } }))?.status,
    ).toBe('PENDING');
    await index(created.body.id);
    const reindexed = await t.prisma.knowledgeSource.findUnique({ where: { id: created.body.id } });
    expect(reindexed?.status).toBe('READY');
    expect(await t.prisma.knowledgeChunk.count({ where: { sourceId: created.body.id } })).toBe(
      reindexed?.chunkCount,
    );

    await t
      .http()
      .delete(`/api/v1/knowledge/sources/${created.body.id}`)
      .set(tenant.headers)
      .expect(204);
    expect(await t.prisma.knowledgeChunk.count({ where: { sourceId: created.body.id } })).toBe(0);
    await t
      .http()
      .get(`/api/v1/knowledge/sources/${created.body.id}`)
      .set(tenant.headers)
      .expect(404);
  });

  it('ranks with the SQL path the same way as in memory', async () => {
    const created = await t
      .http()
      .post('/api/v1/knowledge/sources')
      .set(tenant.headers)
      .send({
        name: 'Shipping',
        type: 'MARKDOWN',
        content: '# Shipping\n\nOrders ship within two days.\n\nExpress shipping costs extra.',
      })
      .expect(201);
    await index(created.body.id);
    const { PgArrayVectorStore } =
      await import('../src/modules/knowledge-base/retrieval/pg-array.vector-store');
    const { MockEmbeddingsProvider } = await import('../src/modules/ai-agents/llm/mock.provider');
    const store = new PgArrayVectorStore(t.prisma);
    const [queryVector] = await new MockEmbeddingsProvider().embed([
      'Orders ship within two days.',
    ]);
    const params = {
      organizationId: tenant.organizationId,
      sourceIds: [created.body.id],
      queryVector,
      topK: 2,
    };
    const sql = await store.searchSql(params);
    const memory = await store.searchInMemory(params);
    expect(sql.map((r) => r.chunkId)).toEqual(memory.map((r) => r.chunkId));
    expect(sql[0].score).toBeCloseTo(memory[0].score, 6);
  });

  async function upload(name: string, type: 'PDF' | 'DOCX', file: Buffer, filename: string) {
    const contentType = type === 'PDF' ? PDF_MIME_TYPE : DOCX_MIME_TYPE;
    const res = await t
      .http()
      .post('/api/v1/knowledge/sources/upload')
      .set(tenant.headers)
      .field('name', name)
      .field('type', type)
      .attach('file', file, { filename, contentType })
      .expect(201);
    await index(res.body.id);
    return t.prisma.knowledgeSource.findUniqueOrThrow({ where: { id: res.body.id } });
  }

  it('extracts, indexes and searches uploaded PDF and DOCX sources', async () => {
    const pdf = await upload('Warranty', 'PDF', fixture('sample.pdf'), 'warranty.pdf');
    expect(pdf.status).toBe('READY');
    expect(pdf.chunkCount).toBe(1);
    const docx = await upload('Shipping Guide', 'DOCX', fixture('sample.docx'), 'shipping.docx');
    expect(docx.status).toBe('READY');
    const chunks = await t.prisma.knowledgeChunk.findMany({
      where: { sourceId: { in: [pdf.id, docx.id] } },
      orderBy: { content: 'asc' },
    });
    expect(chunks.map((c) => c.content)).toEqual([
      'Shipping guide. Orders above fifty dollars ship free within three days.',
      'Warranty policy. Every Acme kettle carries a two year warranty.',
    ]);
    const search = async (query: string) =>
      (
        await t
          .http()
          .post('/api/v1/knowledge/sources/search')
          .set(tenant.headers)
          .send({ query, sourceIds: [pdf.id, docx.id], topK: 1 })
          .expect(200)
      ).body.items[0];
    expect((await search('kettle two year warranty')).sourceName).toBe('Warranty');
    expect((await search('orders ship free within three days')).sourceName).toBe('Shipping Guide');
  });

  it('marks encrypted and corrupt uploads FAILED with a clear reason', async () => {
    const encrypted = await upload('Locked', 'PDF', fixture('encrypted.pdf'), 'locked.pdf');
    expect(encrypted.status).toBe('FAILED');
    expect(encrypted.error).toContain('password protected');
    const corrupt = await upload('Broken', 'DOCX', Buffer.from('not a zip'), 'broken.docx');
    expect(corrupt.status).toBe('FAILED');
    expect(corrupt.error).toContain('not a DOCX');
  });

  it('isolates tenants and validates input', async () => {
    const other = await t.createTenant();
    const mine = await t
      .http()
      .post('/api/v1/knowledge/sources')
      .set(tenant.headers)
      .send({ name: 'Private', type: 'TEXT', content: 'Secret discount code is 42.' })
      .expect(201);
    await t.http().get(`/api/v1/knowledge/sources/${mine.body.id}`).set(other.headers).expect(404);
    await t
      .http()
      .delete(`/api/v1/knowledge/sources/${mine.body.id}`)
      .set(other.headers)
      .expect(404);
    await t
      .http()
      .post(`/api/v1/knowledge/sources/${mine.body.id}/reindex`)
      .set(other.headers)
      .expect(404);
    await t
      .http()
      .post('/api/v1/knowledge/sources')
      .set(tenant.headers)
      .send({ name: 'x', type: 'URL' })
      .expect(400);
    await t
      .http()
      .post('/api/v1/knowledge/sources')
      .set(tenant.headers)
      .send({ name: 'x', type: 'TEXT' })
      .expect(400);
  });
});
