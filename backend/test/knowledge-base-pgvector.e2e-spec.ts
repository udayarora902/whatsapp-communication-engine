import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MockEmbeddingsProvider } from '../src/modules/ai-agents/llm/mock.provider';
import { KnowledgeIndexingService } from '../src/modules/knowledge-base/indexing/knowledge-indexing.service';
import { PgArrayVectorStore } from '../src/modules/knowledge-base/retrieval/pg-array.vector-store';
import { splitSqlStatements } from '../src/modules/knowledge-base/retrieval/pgvector.sql';
import { PgVectorStore } from '../src/modules/knowledge-base/retrieval/pgvector.vector-store';
import { VectorStoreFactory } from '../src/modules/knowledge-base/retrieval/vector-store.factory';
import { TestApp, TestTenant } from './utils/test-app';

// The decision has to be made synchronously at load time so Jest can report the suite as
// skipped; psql is asked directly because the Nest app is not up yet.
function vectorExtensionAvailable(): boolean {
  const url = (process.env.DATABASE_URL ?? '')
    .replace(/([?&])schema=[^&]*&?/, '$1')
    .replace(/[?&]$/, '');
  try {
    const out = execFileSync(
      'psql',
      [url, '-Atc', "SELECT count(*) FROM pg_available_extensions WHERE name = 'vector'"],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return out.trim() === '1';
  } catch {
    return false;
  }
}

const describeIfVector = vectorExtensionAvailable() ? describe : describe.skip;
const DIMS = 64;
const ENABLE_SQL = join(__dirname, '../scripts/pgvector/enable.sql');

describeIfVector('pgvector store (e2e, requires the vector extension)', () => {
  const t = new TestApp();
  let tenant: TestTenant;
  let sourceId: string;

  async function enablePgvector(): Promise<void> {
    const script = readFileSync(ENABLE_SQL, 'utf8').replace(/:dims\b/g, String(DIMS));
    // One interactive transaction pins a single connection, so SET search_path applies to the
    // statements that follow it.
    await t.prisma.$transaction(async (tx) => {
      for (const statement of splitSqlStatements(script)) {
        await tx.$executeRawUnsafe(statement);
      }
    });
  }

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    await t.prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS vectors CASCADE');
    tenant = await t.createTenant();
  });

  afterAll(async () => {
    await t.prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS vectors CASCADE');
    await t.close();
  });

  it('falls back to pgarray before the vectors table exists', async () => {
    expect((await VectorStoreFactory.create('pgvector', t.prisma)).kind).toBe('pgarray');
  });

  it('backfills existing chunks and ranks like the array store', async () => {
    const created = await t
      .http()
      .post('/api/v1/knowledge/sources')
      .set(tenant.headers)
      .send({
        name: 'Care Guide',
        type: 'MARKDOWN',
        content: '# Care\n\nWash the kettle monthly with vinegar.\n\nNever put the base in water.',
      })
      .expect(201);
    sourceId = created.body.id;
    await t.app
      .get(KnowledgeIndexingService)
      .indexSource({ organizationId: tenant.organizationId, sourceId });
    await enablePgvector();
    const store = await VectorStoreFactory.create('pgvector', t.prisma);
    expect(store).toBeInstanceOf(PgVectorStore);
    expect((store as PgVectorStore).options.dimensions).toBe(DIMS);
    const rows = await t.prisma.$queryRawUnsafe<Array<{ n: number }>>(
      'SELECT count(*)::int AS n FROM vectors.knowledge_chunk_embeddings',
    );
    const chunkCount = await t.prisma.knowledgeChunk.count({ where: { sourceId } });
    expect(rows[0].n).toBe(chunkCount);

    const [queryVector] = await new MockEmbeddingsProvider().embed([
      'wash the kettle with vinegar',
    ]);
    const params = {
      organizationId: tenant.organizationId,
      sourceIds: [sourceId],
      queryVector,
      topK: 2,
    };
    const viaVector = await store.search(params);
    const viaArray = await new PgArrayVectorStore(t.prisma).searchInMemory(params);
    expect(viaVector.map((r) => r.chunkId)).toEqual(viaArray.map((r) => r.chunkId));
    expect(viaVector[0].score).toBeCloseTo(viaArray[0].score, 5);
    expect(viaVector[0].sourceName).toBe('Care Guide');
  });

  it('upserts on reindex, isolates tenants and cascades deletes', async () => {
    const store = (await VectorStoreFactory.create('pgvector', t.prisma)) as PgVectorStore;
    const chunks = await t.prisma.knowledgeChunk.findMany({ where: { sourceId } });
    await store.upsert({
      organizationId: tenant.organizationId,
      sourceId,
      model: 'mock-embedding-64',
      chunks: chunks.map((c) => ({ id: c.id, embedding: c.embedding })),
    });
    const [queryVector] = await new MockEmbeddingsProvider().embed(['base in water']);
    const other = await t.createTenant();
    expect(
      await store.search({
        organizationId: other.organizationId,
        sourceIds: [sourceId],
        queryVector,
        topK: 3,
      }),
    ).toEqual([]);
    await t.http().delete(`/api/v1/knowledge/sources/${sourceId}`).set(tenant.headers).expect(204);
    const rows = await t.prisma.$queryRawUnsafe<Array<{ n: number }>>(
      'SELECT count(*)::int AS n FROM vectors.knowledge_chunk_embeddings',
    );
    expect(rows[0].n).toBe(0);
  });
});
