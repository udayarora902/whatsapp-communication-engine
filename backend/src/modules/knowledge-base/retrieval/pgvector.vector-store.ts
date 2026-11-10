import { HttpStatus, Logger } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RetrievedChunk } from '../knowledge-base.contracts';
import { buildSearchSql, buildUpsertSql } from './pgvector.sql';
import { VectorSearchParams, VectorStore, VectorUpsertParams } from './vector-store.interface';

export const UPSERT_BATCH_SIZE = 200;

export interface PgVectorStoreOptions {
  dimensions: number;
  extensionSchema: string;
}

interface ScoredRow {
  id: string;
  sourceId: string;
  sourceName: string;
  index: number;
  content: string;
  score: number | null;
}

export class VectorDimensionMismatchError extends DomainError {
  constructor(expected: number, received: number) {
    super(
      'VECTOR_DIMENSION_MISMATCH',
      `The pgvector column stores ${expected} dimensions but the embeddings model produced ${received}. Re-run scripts/pgvector/enable.sh with EMBEDDING_DIMENSIONS=${received} on a fresh table.`,
      HttpStatus.UNPROCESSABLE_ENTITY,
      { expected, received },
    );
  }
}

// Created by VectorStoreFactory only after the vectors table has been verified, so every query
// here can assume the schema, table and extension exist.
export class PgVectorStore implements VectorStore {
  readonly kind = 'pgvector';
  private readonly logger = new Logger(PgVectorStore.name);

  constructor(
    private readonly prisma: PrismaService,
    readonly options: PgVectorStoreOptions,
  ) {}

  async search(params: VectorSearchParams): Promise<RetrievedChunk[]> {
    if (params.sourceIds.length === 0 || params.queryVector.length === 0 || params.topK <= 0) {
      return [];
    }
    if (params.queryVector.length !== this.options.dimensions) {
      // A changed embeddings model needs a reindex; answering without context beats failing.
      this.logger.warn(
        { expected: this.options.dimensions, received: params.queryVector.length },
        'Query vector dimension does not match the pgvector column',
      );
      return [];
    }
    const rows = await this.prisma.$queryRaw<ScoredRow[]>(
      buildSearchSql(params, this.options.extensionSchema),
    );
    return rows.map((row) => ({
      chunkId: row.id,
      sourceId: row.sourceId,
      sourceName: row.sourceName,
      index: row.index,
      content: row.content,
      score: row.score === null ? 0 : Number(row.score),
    }));
  }

  async upsert(params: VectorUpsertParams): Promise<void> {
    const mismatch = params.chunks.find((c) => c.embedding.length !== this.options.dimensions);
    if (mismatch) {
      throw new VectorDimensionMismatchError(this.options.dimensions, mismatch.embedding.length);
    }
    for (let i = 0; i < params.chunks.length; i += UPSERT_BATCH_SIZE) {
      const batch = params.chunks.slice(i, i + UPSERT_BATCH_SIZE).map((chunk) => ({
        chunkId: chunk.id,
        organizationId: params.organizationId,
        sourceId: params.sourceId,
        embedding: chunk.embedding,
        model: params.model,
      }));
      await this.prisma.$executeRaw(buildUpsertSql(batch, this.options.extensionSchema));
    }
  }
}
