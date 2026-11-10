import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { KnowledgeSource } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { LlmProviderRegistry } from '../../ai-agents/llm/llm-provider.registry';
import { KnowledgeIndexJobData } from '../knowledge-base.contracts';
import { VECTOR_STORE, VectorStore } from '../retrieval/vector-store.interface';
import { chunkText } from './chunker';
import { ContentLoaderService } from './content-loader.service';

export const EMBEDDING_BATCH_SIZE = 32;

@Injectable()
export class KnowledgeIndexingService {
  private readonly logger = new Logger(KnowledgeIndexingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly loader: ContentLoaderService,
    private readonly llm: LlmProviderRegistry,
    @Inject(VECTOR_STORE) private readonly store: VectorStore,
  ) {}

  // Idempotent: the chunk set for the source is replaced in one transaction, so a re-run after
  // a crash leaves the same final state. The source stays PROCESSING (and so unsearchable)
  // until chunks and any external vectors are written.
  async indexSource(data: KnowledgeIndexJobData): Promise<KnowledgeSource | null> {
    const source = await this.prisma.knowledgeSource.findFirst({
      where: { id: data.sourceId, organizationId: data.organizationId },
    });
    if (!source) {
      this.logger.warn({ sourceId: data.sourceId }, 'Knowledge source vanished before indexing');
      return null;
    }
    await this.prisma.knowledgeSource.update({
      where: { id: source.id },
      data: { status: 'PROCESSING', error: null },
    });
    try {
      const content = await this.loader.load(source);
      const chunks = chunkText(content);
      const embeddings = this.llm.getEmbeddingsProvider();
      const vectors: number[][] = [];
      for (let i = 0; i < chunks.length; i += EMBEDDING_BATCH_SIZE) {
        const batch = chunks.slice(i, i + EMBEDDING_BATCH_SIZE);
        vectors.push(...(await embeddings.embed(batch.map((c) => c.content))));
      }
      const rows = chunks.map((chunk, i) => ({
        id: randomUUID(),
        organizationId: source.organizationId,
        sourceId: source.id,
        index: chunk.index,
        content: chunk.content,
        tokenCount: chunk.tokenCount,
        embedding: vectors[i],
        embeddingModel: embeddings.model,
      }));
      await this.prisma.runInTransaction(async (tx) => {
        await tx.knowledgeChunk.deleteMany({
          where: { sourceId: source.id, organizationId: source.organizationId },
        });
        if (rows.length > 0) {
          await tx.knowledgeChunk.createMany({ data: rows });
        }
      });
      if (this.store.upsert && rows.length > 0) {
        await this.store.upsert({
          organizationId: source.organizationId,
          sourceId: source.id,
          model: embeddings.model,
          chunks: rows.map((row) => ({ id: row.id, embedding: row.embedding })),
        });
      }
      const updated = await this.prisma.knowledgeSource.update({
        where: { id: source.id },
        data: {
          status: 'READY',
          chunkCount: chunks.length,
          indexedAt: new Date(),
          error: null,
          metadata: {
            ...(typeof source.metadata === 'object' && source.metadata !== null
              ? (source.metadata as object)
              : {}),
            embeddingModel: embeddings.model,
            embeddingDimensions: embeddings.dimensions,
            characterCount: content.length,
          },
        },
      });
      this.logger.log({ sourceId: source.id, chunks: chunks.length }, 'Knowledge source indexed');
      return updated;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Indexing failed';
      this.logger.warn(
        { sourceId: source.id, reason: message.slice(0, 200) },
        'Knowledge indexing failed',
      );
      return this.prisma.knowledgeSource.update({
        where: { id: source.id },
        data: { status: 'FAILED', error: message.slice(0, 1000) },
      });
    }
  }
}
