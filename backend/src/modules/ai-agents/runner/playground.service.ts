import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainError, ValidationDomainError } from '../../../common/errors/domain.errors';
import { UsageService } from '../../billing/usage.service';
import { AiAgentRunsService } from '../ai-agent-runs.service';
import { AiAgentsService } from '../ai-agents.service';
import { normalizeAgentSettings } from '../ai-agents.types';
import { PlaygroundRequestDto } from '../dto/ai-agents.dto';
import { LlmMessage } from '../llm/llm-provider.interface';
import { AgentPipelineService } from './agent-pipeline.service';
import { AiBudgetService } from './ai-budget.service';

export class AiBudgetExhaustedError extends DomainError {
  constructor(details: Record<string, unknown>) {
    super(
      'AI_BUDGET_EXHAUSTED',
      'This agent has used its monthly budget. Raise settings.monthlyBudgetMicros to continue.',
      HttpStatus.PAYMENT_REQUIRED,
      details,
    );
  }
}

// Runs the agent pipeline on a supplied transcript without a conversation and without sending.
// Tools that need a conversation report NO_CONVERSATION instead of acting.
@Injectable()
export class PlaygroundService {
  constructor(
    private readonly agents: AiAgentsService,
    private readonly pipeline: AgentPipelineService,
    private readonly runs: AiAgentRunsService,
    private readonly usage: UsageService,
    private readonly budget: AiBudgetService,
  ) {}

  async test(organizationId: string, agentId: string, dto: PlaygroundRequestDto) {
    const agent = await this.agents.getById(organizationId, agentId);
    const transcript: LlmMessage[] = [];
    for (const m of dto.messages) {
      const last = transcript[transcript.length - 1];
      if (last && last.role === m.role) {
        last.content = `${last.content}\n${m.content}`;
      } else {
        transcript.push({ role: m.role, content: m.content });
      }
    }
    const lastUser = [...transcript].reverse().find((m) => m.role === 'user');
    if (!lastUser || transcript[0].role !== 'user') {
      throw new ValidationDomainError('messages must start with and contain a user message');
    }
    // Playground runs call the real model, so they obey the same plan limit and agent budget.
    await this.usage.assertWithinLimit(organizationId, 'AI_RUNS', 1);
    const settings = normalizeAgentSettings(agent.settings);
    const budget = await this.budget.status(organizationId, agent.id, settings.monthlyBudgetMicros);
    if (budget.exhausted) {
      throw new AiBudgetExhaustedError({
        spentMicros: budget.spentMicros,
        budgetMicros: budget.budgetMicros,
      });
    }
    const started = Date.now();
    const run = await this.runs.start({
      organizationId,
      agentId: agent.id,
      conversationId: null,
      provider: agent.provider,
      model: agent.model,
    });
    try {
      const result = await this.pipeline.run({
        agent,
        transcript,
        latestUserText: lastUser.content,
        context: {
          organizationId,
          agentId: agent.id,
          runId: run.id,
          knowledgeSourceIds: agent.knowledgeSourceIds,
        },
      });
      await this.runs.finish(organizationId, run.id, {
        status: result.escalationReason ? 'ESCALATED' : 'COMPLETED',
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        costMicros: result.costMicros,
        toolCalls: result.toolRecords,
        retrievedChunkIds: result.retrievedChunks.map((c) => c.chunkId),
        outcome: result.pricingEstimated ? 'playground;pricing_estimated' : 'playground',
        latencyMs: Date.now() - started,
      });
      return {
        runId: run.id,
        reply: result.reply,
        escalated: Boolean(result.escalationReason),
        escalationReason: result.escalationReason ?? null,
        toolCalls: result.toolRecords,
        retrievedChunks: result.retrievedChunks,
        usage: result.usage,
        costMicros: Number(result.costMicros),
        pricingKnown: result.pricingKnown,
        pricingEstimated: result.pricingEstimated,
      };
    } catch (error) {
      await this.runs.finish(organizationId, run.id, {
        status: 'FAILED',
        inputTokens: 0,
        outputTokens: 0,
        costMicros: BigInt(0),
        toolCalls: [],
        retrievedChunkIds: [],
        outcome: 'playground',
        error: error instanceof Error ? error.message : 'Playground run failed',
        latencyMs: Date.now() - started,
      });
      throw error;
    }
  }
}
