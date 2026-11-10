import { PrismaService } from '../../../infra/prisma/prisma.service';
import { PgArrayVectorStore } from './pg-array.vector-store';
import { PgVectorStore, VectorDimensionMismatchError } from './pgvector.vector-store';
import { VectorStoreFactory } from './vector-store.factory';

function prismaReturning(...results: unknown[]) {
  const queryRaw = jest.fn();
  for (const result of results) {
    if (result instanceof Error) {
      queryRaw.mockRejectedValueOnce(result);
    } else {
      queryRaw.mockResolvedValueOnce(result);
    }
  }
  return { $queryRaw: queryRaw, $executeRaw: jest.fn() } as unknown as PrismaService & {
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
  };
}

describe('VectorStoreFactory', () => {
  it('uses the array store unless pgvector is requested', async () => {
    const prisma = prismaReturning();
    expect(await VectorStoreFactory.create('pgarray', prisma)).toBeInstanceOf(PgArrayVectorStore);
    expect(await VectorStoreFactory.create(undefined, prisma)).toBeInstanceOf(PgArrayVectorStore);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('falls back to the array store when the vectors table is missing', async () => {
    const prisma = prismaReturning([{ exists: false }]);
    const store = await VectorStoreFactory.create('pgvector', prisma);
    expect(store.kind).toBe('pgarray');
  });

  it('falls back when detection itself fails', async () => {
    const prisma = prismaReturning(new Error('permission denied'));
    expect((await VectorStoreFactory.create('pgvector', prisma)).kind).toBe('pgarray');
  });

  it('builds a pgvector store with the discovered dimension and schema', async () => {
    const prisma = prismaReturning(
      [{ exists: true }],
      [{ dimensions: 64, extensionSchema: 'extensions' }],
    );
    const store = await VectorStoreFactory.create('pgvector', prisma);
    expect(store).toBeInstanceOf(PgVectorStore);
    expect((store as PgVectorStore).options).toEqual({
      dimensions: 64,
      extensionSchema: 'extensions',
    });
  });
});

describe('PgVectorStore', () => {
  const options = { dimensions: 2, extensionSchema: 'vectors' };

  it('skips queries whose dimension does not match the column', async () => {
    const prisma = prismaReturning();
    const store = new PgVectorStore(prisma, options);
    const params = { organizationId: 'o', sourceIds: ['s'], queryVector: [1, 2, 3], topK: 2 };
    expect(await store.search(params)).toEqual([]);
    expect(await store.search({ ...params, sourceIds: [] })).toEqual([]);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('maps rows and coerces numeric scores', async () => {
    const prisma = prismaReturning([
      { id: 'c', sourceId: 's', sourceName: 'Docs', index: 0, content: 'x', score: '0.75' },
    ]);
    const store = new PgVectorStore(prisma, options);
    const result = await store.search({
      organizationId: 'o',
      sourceIds: ['s'],
      queryVector: [1, 0],
      topK: 1,
    });
    expect(result).toEqual([
      { chunkId: 'c', sourceId: 's', sourceName: 'Docs', index: 0, content: 'x', score: 0.75 },
    ]);
  });

  it('rejects upserts with the wrong dimension and batches valid ones', async () => {
    const prisma = prismaReturning();
    const store = new PgVectorStore(prisma, options);
    await expect(
      store.upsert({
        organizationId: 'o',
        sourceId: 's',
        model: 'm',
        chunks: [{ id: 'a', embedding: [1] }],
      }),
    ).rejects.toBeInstanceOf(VectorDimensionMismatchError);
    const chunks = Array.from({ length: 450 }, (_, i) => ({ id: `c${i}`, embedding: [1, 0] }));
    await store.upsert({ organizationId: 'o', sourceId: 's', model: 'm', chunks });
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(3);
  });
});
