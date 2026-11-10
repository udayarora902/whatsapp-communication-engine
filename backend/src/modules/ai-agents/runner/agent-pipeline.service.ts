import { Injectable, Logger } from '@nestjs/common';
import { AiAgent, AiAgentTool } from '@prisma/client';
import { RetrievedChunk } from '../../knowledge-base/knowledge-base.contracts';
import { RetrievalService } from '../../knowledge-base/retrieval/retrieval.service';
import {
  ESCALATE_TOOL,
  EscalationRules,
  ResponseRules,
  normalizeAgentSettings,
  normalizeEscalationRules,
  normalizeResponseRules,
} from '../ai-agents.types';
import { LlmMessage, LlmUsage } from '../llm/llm-provider.interface';
import { LlmProviderRegistry } from '../llm/llm-provider.registry';
import { estimateCostMicros } from '../llm/pricing';
import {
  RunContext,
  ToolExecutorService,
  toLlmToolDefinitions,
} from '../tools/tool-executor.service';
import { ToolExecutionRecord } from '../tools/tool-handler.interface';
import { EscalationReason, isLowConfidence, postProcessReply } from './escalation';
import { redactPii, redactTranscript } from './pii-redaction';
import { ContactSummary, buildSystemPrompt } from './prompt-builder';
import { runToolLoop } from './tool-loop';
import { wrapCustomerTurns } from './untrusted-content';

export const RETRIEVAL_TOP_K = 5;

export interface PipelineInput {
  agent: AiAgent & { tools: AiAgentTool[] };
  transcript: LlmMessage[];
  latestUserText: string;
  contact?: ContactSummary;
  context: RunContext;
}

export interface PipelineResult {
  reply: string;
  rawText: string;
  escalationReason?: EscalationReason;
  escalatedByTool: boolean;
  toolRecords: ToolExecutionRecord[];
  retrievedChunks: RetrievedChunk[];
  usage: LlmUsage;
  costMicros: bigint;
  pricingKnown: boolean;
  pricingEstimated: boolean;
  usedFallback: boolean;
  responseRules: ResponseRules;
  escalationRules: EscalationRules;
}

// Shared by the conversation processor and the playground so both exercise the same prompt,
// retrieval, tool loop and post processing.
@Injectable()
export class AgentPipelineService {
  private readonly logger = new Logger(AgentPipelineService.name);

  constructor(
    private readonly llm: LlmProviderRegistry,
    private readonly retrieval: RetrievalService,
    private readonly executor: ToolExecutorService,
  ) {}

  async run(input: PipelineInput): Promise<PipelineResult> {
    const { agent } = input;
    const responseRules = normalizeResponseRules(agent.responseRules);
    const escalationRules = normalizeEscalationRules(agent.escalationRules);
    const settings = normalizeAgentSettings(agent.settings);
    const provider = this.llm.getChatProvider(agent.provider);
    // The embeddings provider is also a third party, so the retrieval query is masked too.
    const retrievedChunks = await this.retrieve(
      agent,
      settings.redactPii ? redactPii(input.latestUserText) : input.latestUserText,
    );
    const toolRows = agent.tools.filter((t) => t.isEnabled);
    const tools = toLlmToolDefinitions(toolRows);
    const system = buildSystemPrompt({
      agent,
      responseRules,
      contact: input.contact,
      retrievedChunks,
      hasEscalateTool:
        tools.some((t) => t.name === ESCALATE_TOOL) && Boolean(input.context.conversationId),
      toolNames: tools.map((t) => t.name),
    });
    const loop = await runToolLoop({
      provider,
      request: {
        model: agent.model,
        system,
        tools,
        maxOutputTokens: agent.maxOutputTokens,
        temperature: agent.temperature,
      },
      // Redaction happens before wrapping so the masks land inside the customer data section.
      transcript: wrapCustomerTurns(
        settings.redactPii ? redactTranscript(input.transcript) : input.transcript,
      ),
      toolRows,
      executor: this.executor,
      context: input.context,
    });
    const processed = postProcessReply(loop.text, responseRules);
    let escalationReason: EscalationReason | undefined;
    if (loop.escalateRequested) {
      escalationReason = 'tool_requested';
    } else if (processed.escalated) {
      escalationReason = 'token';
    } else if (escalationRules.onToolFailure && loop.toolFailures > 0) {
      escalationReason = 'tool_failure';
    } else if (escalationRules.onLowConfidence && isLowConfidence(loop.text)) {
      escalationReason = 'low_confidence';
    }
    const cost = estimateCostMicros(agent.model, loop.usage.inputTokens, loop.usage.outputTokens);
    if (!cost.known) {
      this.logger.warn(
        { model: agent.model, agentId: agent.id },
        'No pricing for model, cost recorded as zero',
      );
    }
    return {
      reply: processed.text,
      rawText: loop.text,
      escalationReason,
      escalatedByTool: loop.escalateRequested,
      toolRecords: loop.toolRecords,
      retrievedChunks,
      usage: loop.usage,
      costMicros: cost.costMicros,
      pricingKnown: cost.known,
      pricingEstimated: cost.estimated,
      usedFallback: processed.usedFallback,
      responseRules,
      escalationRules,
    };
  }

  // Retrieval problems such as a missing embeddings key degrade to an answer without context
  // rather than failing the customer reply.
  private async retrieve(agent: AiAgent, query: string): Promise<RetrievedChunk[]> {
    if (agent.knowledgeSourceIds.length === 0 || query.trim().length === 0) {
      return [];
    }
    try {
      return await this.retrieval.search(agent.organizationId, query, {
        sourceIds: agent.knowledgeSourceIds,
        topK: RETRIEVAL_TOP_K,
      });
    } catch (error) {
      this.logger.warn(
        { agentId: agent.id, reason: error instanceof Error ? error.message : String(error) },
        'Knowledge retrieval failed',
      );
      return [];
    }
  }
}
