import { Injectable } from '@nestjs/common';
import { RetrievalService } from '../../../knowledge-base/retrieval/retrieval.service';
import { ToolExecutionContext, ToolHandler } from '../tool-handler.interface';

@Injectable()
export class SearchKnowledgeHandler implements ToolHandler {
  readonly key = 'search_knowledge' as const;

  constructor(private readonly retrieval: RetrievalService) {}

  async execute(input: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown> {
    if (context.knowledgeSourceIds.length === 0) {
      return { passages: [], note: 'This agent has no knowledge sources attached.' };
    }
    const topK = typeof input.topK === 'number' ? Math.min(Math.max(input.topK, 1), 10) : 5;
    const chunks = await this.retrieval.search(context.organizationId, String(input.query ?? ''), {
      sourceIds: context.knowledgeSourceIds,
      topK,
    });
    return {
      passages: chunks.map((c) => ({
        source: c.sourceName,
        score: Number(c.score.toFixed(3)),
        text: c.content,
      })),
    };
  }
}
