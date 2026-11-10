import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { CacheService } from '../../../infra/redis/cache.service';

export const BUDGET_CACHE_SECONDS = 60;

export interface BudgetStatus {
  exhausted: boolean;
  spentMicros: number;
  budgetMicros?: number;
}

export function startOfUtcMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

// A budget of zero is a deliberate "spend nothing" switch, so the comparison is inclusive.
export function isBudgetExhausted(spentMicros: number, budgetMicros: number | undefined): boolean {
  return budgetMicros !== undefined && spentMicros >= budgetMicros;
}

// Month to date spend is summed from the runs table and cached briefly, so a busy agent does not
// aggregate on every message. The cache can let a burst overshoot by up to a minute of spend,
// which is the accepted trade for not hitting the database per reply.
@Injectable()
export class AiBudgetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async monthToDateSpendMicros(
    organizationId: string,
    agentId: string,
    now = new Date(),
  ): Promise<number> {
    const start = startOfUtcMonth(now);
    const period = start.toISOString().slice(0, 7);
    return this.cache.remember(
      `ai-budget:${organizationId}:${agentId}:${period}`,
      BUDGET_CACHE_SECONDS,
      async () => {
        const result = await this.prisma.aiRun.aggregate({
          where: { organizationId, agentId, createdAt: { gte: start } },
          _sum: { costMicros: true },
        });
        return Number(result._sum.costMicros ?? 0);
      },
    );
  }

  async status(
    organizationId: string,
    agentId: string,
    budgetMicros: number | undefined,
  ): Promise<BudgetStatus> {
    if (budgetMicros === undefined) {
      return { exhausted: false, spentMicros: 0 };
    }
    const spentMicros = await this.monthToDateSpendMicros(organizationId, agentId);
    return { exhausted: isBudgetExhausted(spentMicros, budgetMicros), spentMicros, budgetMicros };
  }
}
