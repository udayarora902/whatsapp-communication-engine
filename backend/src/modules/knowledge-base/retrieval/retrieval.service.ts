import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { LlmProviderRegistry } from '../../ai-agents/llm/llm-provider.registry';
import {
  KnowledgeRetrievalPort,
  RetrievalOptions,
  RetrievedChunk,
} from '../knowledge-base.contracts';
import { VECTOR_STORE, VectorStore } from './vector-store.interface';

export const DEFAULT_TOP_K = 5;
export const MAX_TOP_K = 20;

@Injectable()
export class RetrievalService implements KnowledgeRetrievalPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmProviderRegistry,
    @Inject(VECTOR_STORE) private readonly store: VectorStore,
  ) {}

  async search(
    organizationId: string,
    query: string,
    options: RetrievalOptions = {},
  ): Promise<RetrievedChunk[]> {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      return [];
    }
    const topK = Math.min(Math.max(options.topK ?? DEFAULT_TOP_K, 1), MAX_TOP_K);
    // Only READY sources that belong to the organization are searchable, whatever ids the
    // caller passes in.
    const sources = await this.prisma.knowledgeSource.findMany({
      where: {
        organizationId,
        status: 'READY',
        ...(options.sourceIds && options.sourceIds.length > 0
          ? { id: { in: options.sourceIds } }
          : {}),
      },
      select: { id: true },
      take: 500,
    });
    if (sources.length === 0) {
      return [];
    }
    const [queryVector] = await this.llm.getEmbeddingsProvider().embed([trimmed]);
    return this.store.search({
      organizationId,
      sourceIds: sources.map((s) => s.id),
      queryVector,
      topK,
    });
  }
}
