import { Injectable } from '@nestjs/common';
import { AiRun, AiRunStatus, Prisma } from '@prisma/client';
import { paginate, Paginated, PaginationQueryDto } from '../../common/dto/pagination.dto';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { pricingFor } from './llm/pricing';
import { ToolExecutionRecord } from './tools/tool-handler.interface';

export type PublicAiRun = Omit<AiRun, 'costMicros'> & { costMicros: number };

export interface FinishRunInput {
  status: AiRunStatus;
  inputTokens: number;
  outputTokens: number;
  costMicros: bigint;
  toolCalls: ToolExecutionRecord[];
  retrievedChunkIds: string[];
  outcome?: string;
  error?: string;
  latencyMs: number;
}

// BigInt does not survive JSON serialization, and micros fit comfortably in a double.
export function toPublicRun(run: AiRun): PublicAiRun {
  return { ...run, costMicros: Number(run.costMicros) };
}

export interface RunChunkDetail {
  chunkId: string;
  sourceId: string | null;
  sourceName: string | null;
  index: number | null;
  content: string | null;
  missing: boolean;
}

@Injectable()
export class AiAgentRunsService {
  constructor(private readonly prisma: PrismaService) {}

  // A deterministic run id makes retries of the same job reuse the same row.
  async start(input: {
    id?: string;
    organizationId: string;
    agentId: string;
    conversationId: string | null;
    provider: string;
    model: string;
  }): Promise<AiRun> {
    if (input.id) {
      return this.prisma.aiRun.upsert({
        where: { id: input.id },
        create: { ...input, id: input.id, status: 'RUNNING' },
        update: { status: 'RUNNING', error: null },
      });
    }
    return this.prisma.aiRun.create({ data: { ...input, status: 'RUNNING' } });
  }

  async findById(organizationId: string, id: string): Promise<AiRun | null> {
    return this.prisma.aiRun.findFirst({ where: { id, organizationId } });
  }

  async finish(organizationId: string, runId: string, input: FinishRunInput): Promise<AiRun> {
    await this.prisma.aiRun.updateMany({
      where: { id: runId, organizationId },
      data: {
        status: input.status,
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        costMicros: input.costMicros,
        toolCalls: input.toolCalls as unknown as Prisma.InputJsonValue,
        retrievedChunkIds: input.retrievedChunkIds,
        outcome: input.outcome,
        error: input.error?.slice(0, 1000),
        latencyMs: input.latencyMs,
        finishedAt: new Date(),
      },
    });
    const run = await this.findById(organizationId, runId);
    if (!run) {
      throw new NotFoundDomainError('AI run', runId);
    }
    return run;
  }

  async list(
    organizationId: string,
    agentId: string,
    query: PaginationQueryDto,
  ): Promise<Paginated<PublicAiRun>> {
    await this.assertAgent(organizationId, agentId);
    const where: Prisma.AiRunWhereInput = { organizationId, agentId };
    const [items, total] = await Promise.all([
      this.prisma.aiRun.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.aiRun.count({ where }),
    ]);
    return paginate(items.map(toPublicRun), total, query);
  }

  // Audit view of one run. Retrieved chunks are resolved to their current content and source
  // name; chunks removed by a later reindex or source deletion are reported as missing.
  async getDetail(organizationId: string, agentId: string, runId: string) {
    const run = await this.prisma.aiRun.findFirst({
      where: { id: runId, organizationId, agentId },
    });
    if (!run) {
      throw new NotFoundDomainError('AI run', runId);
    }
    const chunks =
      run.retrievedChunkIds.length > 0
        ? await this.prisma.knowledgeChunk.findMany({
            where: { organizationId, id: { in: run.retrievedChunkIds } },
            select: {
              id: true,
              sourceId: true,
              index: true,
              content: true,
              source: { select: { name: true } },
            },
          })
        : [];
    const byId = new Map(chunks.map((c) => [c.id, c]));
    const retrievedChunks: RunChunkDetail[] = run.retrievedChunkIds.map((chunkId) => {
      const chunk = byId.get(chunkId);
      return chunk
        ? {
            chunkId,
            sourceId: chunk.sourceId,
            sourceName: chunk.source.name,
            index: chunk.index,
            content: chunk.content,
            missing: false,
          }
        : { chunkId, sourceId: null, sourceName: null, index: null, content: null, missing: true };
    });
    return { ...toPublicRun(run), pricing: pricingFor(run.model), retrievedChunks };
  }

  async metrics(organizationId: string, agentId: string, range: { from?: Date; to?: Date }) {
    await this.assertAgent(organizationId, agentId);
    const to = range.to ?? new Date();
    const from = range.from ?? new Date(to.getTime() - 30 * 24 * 3600 * 1000);
    const groups = await this.prisma.aiRun.groupBy({
      by: ['status'],
      where: { organizationId, agentId, createdAt: { gte: from, lte: to } },
      _count: { _all: true },
      _sum: { inputTokens: true, outputTokens: true, costMicros: true, latencyMs: true },
    });
    const byStatus: Record<AiRunStatus, number> = {
      RUNNING: 0,
      COMPLETED: 0,
      ESCALATED: 0,
      FAILED: 0,
    };
    let total = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let costMicros = 0;
    let latencySum = 0;
    let finished = 0;
    for (const g of groups) {
      byStatus[g.status] = g._count._all;
      total += g._count._all;
      inputTokens += g._sum.inputTokens ?? 0;
      outputTokens += g._sum.outputTokens ?? 0;
      costMicros += Number(g._sum.costMicros ?? 0);
      if (g.status !== 'RUNNING') {
        latencySum += g._sum.latencyMs ?? 0;
        finished += g._count._all;
      }
    }
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      totalRuns: total,
      byStatus,
      escalationRate: total > 0 ? byStatus.ESCALATED / total : 0,
      averageLatencyMs: finished > 0 ? Math.round(latencySum / finished) : 0,
      inputTokens,
      outputTokens,
      costMicros,
    };
  }

  private async assertAgent(organizationId: string, agentId: string): Promise<void> {
    const agent = await this.prisma.aiAgent.findFirst({
      where: { id: agentId, organizationId },
      select: { id: true },
    });
    if (!agent) {
      throw new NotFoundDomainError('AI agent', agentId);
    }
  }
}
