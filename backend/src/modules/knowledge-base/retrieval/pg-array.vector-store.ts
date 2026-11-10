import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RetrievedChunk } from '../knowledge-base.contracts';
import { rankByCosine, vectorNorm } from './cosine';
import { VectorSearchParams, VectorStore } from './vector-store.interface';

// Below this many candidate chunks a single round trip that loads the vectors and ranks them
// in process is cheaper than the per row unnest join; above it the database does the work.
export const IN_MEMORY_THRESHOLD = 500;
export const MAX_SQL_CANDIDATES = 5000;

interface ScoredRow {
  id: string;
  sourceId: string;
  sourceName: string;
  index: number;
  content: string;
  score: number | null;
}

@Injectable()
export class PgArrayVectorStore implements VectorStore {
  readonly kind = 'pgarray';

  constructor(private readonly prisma: PrismaService) {}

  async search(params: VectorSearchParams): Promise<RetrievedChunk[]> {
    if (params.sourceIds.length === 0 || params.queryVector.length === 0 || params.topK <= 0) {
      return [];
    }
    const count = await this.prisma.knowledgeChunk.count({
      where: { organizationId: params.organizationId, sourceId: { in: params.sourceIds } },
    });
    if (count === 0) {
      return [];
    }
    return count <= IN_MEMORY_THRESHOLD ? this.searchInMemory(params) : this.searchSql(params);
  }

  async searchInMemory(params: VectorSearchParams): Promise<RetrievedChunk[]> {
    const chunks = await this.prisma.knowledgeChunk.findMany({
      where: {
        organizationId: params.organizationId,
        sourceId: { in: params.sourceIds },
      },
      select: {
        id: true,
        sourceId: true,
        index: true,
        content: true,
        embedding: true,
        source: { select: { name: true } },
      },
      take: MAX_SQL_CANDIDATES,
    });
    const dimension = params.queryVector.length;
    const ranked = rankByCosine(
      params.queryVector,
      chunks.filter((c) => c.embedding.length === dimension),
      params.topK,
    );
    return ranked.map(({ item, score }) => ({
      chunkId: item.id,
      sourceId: item.sourceId,
      sourceName: item.source.name,
      index: item.index,
      content: item.content,
      score,
    }));
  }

  // Cosine similarity over double precision arrays: the chunk vector and the query vector are
  // unnested with ordinality, joined on position, and the dot product is divided by both norms.
  async searchSql(params: VectorSearchParams): Promise<RetrievedChunk[]> {
    const queryNorm = vectorNorm(params.queryVector);
    if (queryNorm === 0) {
      return [];
    }
    const rows = await this.prisma.$queryRaw<ScoredRow[]>(Prisma.sql`
      SELECT c.id, c."sourceId", s.name AS "sourceName", c.index, c.content,
        (
          SELECT SUM(a.v * b.v)
          FROM unnest(c.embedding) WITH ORDINALITY AS a(v, i)
          JOIN unnest(${params.queryVector}::float8[]) WITH ORDINALITY AS b(v, i) ON a.i = b.i
        ) / NULLIF(sqrt((SELECT SUM(e * e) FROM unnest(c.embedding) AS e)) * ${queryNorm}::float8, 0) AS score
      FROM knowledge_chunks c
      JOIN knowledge_sources s ON s.id = c."sourceId"
      WHERE c."organizationId" = ${params.organizationId}::uuid
        AND c."sourceId" = ANY(${params.sourceIds}::uuid[])
        AND cardinality(c.embedding) = ${params.queryVector.length}
      ORDER BY score DESC NULLS LAST
      LIMIT ${params.topK}
    `);
    return rows.map((row) => ({
      chunkId: row.id,
      sourceId: row.sourceId,
      sourceName: row.sourceName,
      index: row.index,
      content: row.content,
      score: row.score ?? 0,
    }));
  }
}
