import { AiAgentTool } from '@prisma/client';
import { ESCALATE_TOOL } from '../ai-agents.types';
import {
  LlmChatRequest,
  LlmMessage,
  LlmProvider,
  LlmStopReason,
  LlmUsage,
  toolResultMessage,
} from '../llm/llm-provider.interface';
import { RunContext, ToolExecutorService } from '../tools/tool-executor.service';
import { ToolExecutionRecord } from '../tools/tool-handler.interface';
import { wrapToolResults } from './untrusted-content';

export const MAX_TOOL_ITERATIONS = 5;

export interface ToolLoopInput {
  provider: LlmProvider;
  request: Omit<LlmChatRequest, 'messages'>;
  transcript: LlmMessage[];
  toolRows: AiAgentTool[];
  executor: ToolExecutorService;
  context: RunContext;
  maxIterations?: number;
}

export interface ToolLoopResult {
  text: string;
  stopReason: LlmStopReason;
  usage: LlmUsage;
  toolRecords: ToolExecutionRecord[];
  escalateRequested: boolean;
  toolFailures: number;
  iterations: number;
}

// The loop alternates model calls and tool executions until the model stops asking for tools or
// the iteration cap is reached. Tool results are always returned together in one message.
export async function runToolLoop(input: ToolLoopInput): Promise<ToolLoopResult> {
  const maxIterations = input.maxIterations ?? MAX_TOOL_ITERATIONS;
  const messages: LlmMessage[] = [...input.transcript];
  const usage: LlmUsage = { inputTokens: 0, outputTokens: 0 };
  const toolRecords: ToolExecutionRecord[] = [];
  let escalateRequested = false;
  let toolFailures = 0;
  let lastText = '';
  let stopReason: LlmStopReason = 'other';
  let iterations = 0;
  while (iterations < maxIterations) {
    iterations += 1;
    const response = await input.provider.chat({ ...input.request, messages });
    usage.inputTokens += response.usage.inputTokens;
    usage.outputTokens += response.usage.outputTokens;
    stopReason = response.stopReason;
    if (response.text.length > 0) {
      lastText = response.text;
    }
    if (response.toolCalls.length === 0) {
      break;
    }
    messages.push({ role: 'assistant', content: response.text, toolCalls: response.toolCalls });
    const results = [];
    for (const call of response.toolCalls) {
      const outcome = await input.executor.execute(call, input.toolRows, input.context);
      toolRecords.push(outcome.record);
      results.push(outcome.result);
      if (!outcome.record.ok) {
        toolFailures += 1;
      } else if (call.name === ESCALATE_TOOL) {
        escalateRequested = true;
      }
    }
    // The model sees tool output as delimited, truncated data; the run record keeps it raw.
    messages.push(toolResultMessage(wrapToolResults(results)));
    if (escalateRequested) {
      // One more model turn lets the agent phrase the handover message, then the loop stops.
      const closing = await input.provider.chat({ ...input.request, messages, tools: undefined });
      usage.inputTokens += closing.usage.inputTokens;
      usage.outputTokens += closing.usage.outputTokens;
      lastText = closing.text.length > 0 ? closing.text : lastText;
      stopReason = closing.stopReason;
      iterations += 1;
      break;
    }
  }
  return {
    text: lastText,
    stopReason,
    usage,
    toolRecords,
    escalateRequested,
    toolFailures,
    iterations,
  };
}
