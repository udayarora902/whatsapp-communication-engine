import { Logger } from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { PgArrayVectorStore } from './pg-array.vector-store';
import { buildColumnInfoSql, buildTableExistsSql } from './pgvector.sql';
import { PgVectorStore } from './pgvector.vector-store';
import { VectorStore } from './vector-store.interface';

export type VectorStoreSetting = 'pgarray' | 'pgvector' | undefined;

// Chooses the store once at startup. pgvector is used only when the vectors table created by
// scripts/pgvector/enable.sh exists; otherwise the array store keeps search working.
export class VectorStoreFactory {
  private static readonly logger = new Logger(VectorStoreFactory.name);

  static async create(setting: VectorStoreSetting, prisma: PrismaService): Promise<VectorStore> {
    if (setting !== 'pgvector') {
      return new PgArrayVectorStore(prisma);
    }
    try {
      const [exists] = await prisma.$queryRaw<Array<{ exists: boolean }>>(buildTableExistsSql());
      if (!exists?.exists) {
        this.logger.warn(
          'VECTOR_STORE=pgvector but vectors.knowledge_chunk_embeddings does not exist; run scripts/pgvector/enable.sh. Falling back to pgarray.',
        );
        return new PgArrayVectorStore(prisma);
      }
      const [column] =
        await prisma.$queryRaw<Array<{ dimensions: number; extensionSchema: string }>>(
          buildColumnInfoSql(),
        );
      if (!column || column.dimensions <= 0) {
        this.logger.warn('pgvector embedding column has no dimension; falling back to pgarray.');
        return new PgArrayVectorStore(prisma);
      }
      this.logger.log(
        { dimensions: column.dimensions, extensionSchema: column.extensionSchema },
        'Using the pgvector vector store',
      );
      return new PgVectorStore(prisma, {
        dimensions: Number(column.dimensions),
        extensionSchema: column.extensionSchema,
      });
    } catch (error) {
      this.logger.warn(
        { reason: error instanceof Error ? error.message.slice(0, 200) : String(error) },
        'pgvector detection failed; falling back to pgarray.',
      );
      return new PgArrayVectorStore(prisma);
    }
  }
}
