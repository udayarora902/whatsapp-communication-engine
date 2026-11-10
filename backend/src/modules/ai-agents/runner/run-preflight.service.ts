import { Injectable, Logger } from '@nestjs/common';
import { AiAgent } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SubscriptionInactiveError, UsageLimitExceededError } from '../../billing/billing.errors';
import { UsageService } from '../../billing/usage.service';
import { EscalationRules, normalizeAgentSettings } from '../ai-agents.types';
import { AiBudgetService } from './ai-budget.service';
import { EscalationReason, detectKeywordEscalation, turnLimitReason } from './escalation';

export interface PreflightInput {
  organizationId: string;
  agent: AiAgent;
  conversationId: string;
  latestText: string;
  escalationRules: EscalationRules;
}

// Reasons that hand over without a model call and without counting an AI run.
export const UNBILLED_REASONS: EscalationReason[] = ['usage_limit', 'budget_exhausted'];

// Checks that decide, before any model call, whether the conversation goes to a human.
// Cheap local checks run first; plan limits and the agent budget need a lookup.
@Injectable()
export class RunPreflightService {
  private readonly logger = new Logger(RunPreflightService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly budget: AiBudgetService,
  ) {}

  async escalationReason(input: PreflightInput): Promise<EscalationReason | undefined> {
    const { organizationId, agent } = input;
    const assistantTurns = await this.prisma.message.count({
      where: {
        organizationId,
        conversationId: input.conversationId,
        direction: 'OUTBOUND',
        senderType: 'AI_AGENT',
      },
    });
    const local =
      turnLimitReason(assistantTurns, agent.maxTurnsPerConversation, input.escalationRules) ??
      (detectKeywordEscalation(input.latestText, input.escalationRules) ? 'keyword' : undefined);
    if (local) {
      return local;
    }
    try {
      await this.usage.assertWithinLimit(organizationId, 'AI_RUNS', 1);
    } catch (error) {
      if (error instanceof UsageLimitExceededError || error instanceof SubscriptionInactiveError) {
        this.logger.warn({ organizationId, agentId: agent.id }, 'AI run blocked by plan limits');
        return 'usage_limit';
      }
      throw error;
    }
    const settings = normalizeAgentSettings(agent.settings);
    const budget = await this.budget.status(organizationId, agent.id, settings.monthlyBudgetMicros);
    if (budget.exhausted) {
      this.logger.warn(
        { agentId: agent.id, spentMicros: budget.spentMicros, budgetMicros: budget.budgetMicros },
        'AI agent monthly budget exhausted',
      );
      return 'budget_exhausted';
    }
    return undefined;
  }
}
