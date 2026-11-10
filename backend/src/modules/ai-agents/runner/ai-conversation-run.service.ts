import { Injectable, Logger } from '@nestjs/common';
import { v5 as uuidv5 } from 'uuid';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { EVENTS } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ConversationsService } from '../../inbox/conversations.service';
import { MessagingService } from '../../messaging/messaging.service';
import { AiAgentRunsService } from '../ai-agent-runs.service';
import { AiInboundHandlingInput } from '../ai-agents.contracts';
import { normalizeEscalationRules, normalizeResponseRules } from '../ai-agents.types';
import { LlmProviderError } from '../llm/llm-errors';
import { AgentPipelineService, PipelineResult } from './agent-pipeline.service';
import { AiUsageRecorder } from './ai-usage.recorder';
import { TRANSCRIPT_WINDOW, buildTranscript, latestInboundText } from './conversation-transcript';
import { ConversationRateLimiter } from './conversation-rate-limiter';
import { EscalationReason } from './escalation';
import { summarizeContact } from './prompt-builder';
import { RunPreflightService, UNBILLED_REASONS } from './run-preflight.service';

const RUN_ID_NAMESPACE = '6c1f8f0e-2a4b-4c55-9d1e-6f1a2b3c4d5e';

export type ConversationRunOutcome =
  | { status: 'skipped'; reason: string }
  | { status: 'deferred'; retryAfterMs: number }
  | { status: 'COMPLETED' | 'ESCALATED'; runId: string };

export class TerminalAiRunError extends Error {}

export function runOutcomeLabel(result: PipelineResult): string {
  return [
    result.escalationReason ? `escalated:${result.escalationReason}` : 'replied',
    result.pricingKnown ? null : 'pricing_unknown',
    result.pricingEstimated ? 'pricing_estimated' : null,
  ]
    .filter(Boolean)
    .join(';');
}

@Injectable()
export class AiConversationRunService {
  private readonly logger = new Logger(AiConversationRunService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pipeline: AgentPipelineService,
    private readonly runs: AiAgentRunsService,
    private readonly messaging: MessagingService,
    private readonly conversations: ConversationsService,
    private readonly usage: AiUsageRecorder,
    private readonly preflight: RunPreflightService,
    private readonly rateLimiter: ConversationRateLimiter,
    private readonly events: DomainEventPublisher,
  ) {}

  async handle(
    input: AiInboundHandlingInput,
    isFinalAttempt: boolean,
  ): Promise<ConversationRunOutcome> {
    const { organizationId } = input;
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: input.conversationId, organizationId },
      select: { id: true, aiHandling: true, aiAgentId: true, contactId: true, channelId: true },
    });
    if (!conversation || !conversation.aiHandling || conversation.aiAgentId !== input.agentId) {
      return { status: 'skipped', reason: 'conversation_not_ai_handled' };
    }
    const agent = await this.prisma.aiAgent.findFirst({
      where: { id: input.agentId, organizationId, deletedAt: null, status: 'ACTIVE' },
      include: { tools: true },
    });
    if (!agent) {
      return { status: 'skipped', reason: 'agent_not_active' };
    }
    const runId = uuidv5(`${input.agentId}:${input.messageId}`, RUN_ID_NAMESPACE);
    const existing = await this.runs.findById(organizationId, runId);
    if (existing && existing.status !== 'RUNNING') {
      return { status: 'skipped', reason: 'already_processed' };
    }
    const recent = await this.prisma.message.findMany({
      where: { organizationId, conversationId: conversation.id },
      orderBy: { createdAt: 'desc' },
      take: TRANSCRIPT_WINDOW,
      select: { id: true, direction: true, type: true, body: true, createdAt: true },
    });
    // A burst of customer messages is answered once, by the job for the newest message.
    const newestInbound = recent.find((m) => m.direction === 'INBOUND');
    if (newestInbound && newestInbound.id !== input.messageId) {
      return { status: 'skipped', reason: 'superseded_by_newer_message' };
    }
    const slot = await this.rateLimiter.tryAcquire(organizationId, conversation.id);
    if (!slot.ok) {
      return { status: 'deferred', retryAfterMs: slot.retryAfterMs };
    }
    const started = Date.now();
    await this.runs.start({
      id: runId,
      organizationId,
      agentId: agent.id,
      conversationId: conversation.id,
      provider: agent.provider,
      model: agent.model,
    });
    const send = (text: string) =>
      this.messaging.enqueue({
        organizationId,
        channelId: conversation.channelId,
        contactId: conversation.contactId,
        conversationId: conversation.id,
        type: 'TEXT',
        text,
        senderType: 'AI_AGENT',
        idempotencyKey: `ai:${runId}`,
      });
    const escalationRules = normalizeEscalationRules(agent.escalationRules);
    const responseRules = normalizeResponseRules(agent.responseRules);
    const latestText = latestInboundText(recent);
    try {
      const preReason = await this.preflight.escalationReason({
        organizationId,
        agent,
        conversationId: conversation.id,
        latestText,
        escalationRules,
      });
      if (preReason) {
        await send(responseRules.fallbackMessage);
        await this.escalate(organizationId, conversation.id, agent.id, runId, preReason, false);
        await this.runs.finish(organizationId, runId, {
          status: 'ESCALATED',
          inputTokens: 0,
          outputTokens: 0,
          costMicros: BigInt(0),
          toolCalls: [],
          retrievedChunkIds: [],
          outcome: `escalated:${preReason}`,
          latencyMs: Date.now() - started,
        });
        if (!UNBILLED_REASONS.includes(preReason)) {
          await this.usage.record(organizationId, runId, 0, 0);
        }
        return { status: 'ESCALATED', runId };
      }
      const contact = await this.prisma.contact.findFirst({
        where: { id: conversation.contactId, organizationId },
        include: { tagAssignments: { select: { tag: { select: { name: true } } }, take: 20 } },
      });
      const result = await this.pipeline.run({
        agent,
        transcript: buildTranscript(recent),
        latestUserText: latestText,
        contact: contact
          ? summarizeContact({ ...contact, tags: contact.tagAssignments.map((t) => t.tag.name) })
          : undefined,
        context: {
          organizationId,
          agentId: agent.id,
          runId,
          knowledgeSourceIds: agent.knowledgeSourceIds,
          conversationId: conversation.id,
          contactId: conversation.contactId,
          channelId: conversation.channelId,
        },
      });
      await send(result.reply);
      const status = result.escalationReason ? 'ESCALATED' : 'COMPLETED';
      if (result.escalationReason) {
        await this.escalate(
          organizationId,
          conversation.id,
          agent.id,
          runId,
          result.escalationReason,
          result.escalatedByTool,
        );
      }
      await this.runs.finish(organizationId, runId, {
        status,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        costMicros: result.costMicros,
        toolCalls: result.toolRecords,
        retrievedChunkIds: result.retrievedChunks.map((c) => c.chunkId),
        outcome: runOutcomeLabel(result),
        latencyMs: Date.now() - started,
      });
      await this.usage.record(
        organizationId,
        runId,
        result.usage.inputTokens,
        result.usage.outputTokens,
      );
      return { status, runId };
    } catch (error) {
      await this.rateLimiter.release(organizationId, conversation.id).catch(() => undefined);
      const retryable =
        error instanceof LlmProviderError
          ? error.retryable
          : !(error instanceof TerminalAiRunError);
      const message = error instanceof Error ? error.message : 'AI run failed';
      if (!retryable || isFinalAttempt) {
        await this.runs.finish(organizationId, runId, {
          status: 'FAILED',
          inputTokens: 0,
          outputTokens: 0,
          costMicros: BigInt(0),
          toolCalls: [],
          retrievedChunkIds: [],
          outcome: 'failed',
          error: message,
          latencyMs: Date.now() - started,
        });
      }
      this.logger.warn(
        { runId, agentId: agent.id, retryable, reason: message.slice(0, 200) },
        'AI run failed',
      );
      if (!retryable) {
        throw new TerminalAiRunError(message);
      }
      throw error;
    }
  }

  private async escalate(
    organizationId: string,
    conversationId: string,
    agentId: string,
    runId: string,
    reason: EscalationReason,
    alreadyHandedOver: boolean,
  ): Promise<void> {
    if (!alreadyHandedOver) {
      await this.conversations.requestHumanHandover(
        organizationId,
        conversationId,
        `AI escalation: ${reason}`,
      );
    }
    this.events.publish(EVENTS.AI_ESCALATION_REQUESTED, organizationId, {
      conversationId,
      agentId,
      runId,
      reason,
    });
  }
}
