import Anthropic from '@anthropic-ai/sdk';
import { toLlmProviderError } from './llm-errors';
import {
  LlmChatRequest,
  LlmChatResponse,
  LlmMessage,
  LlmProvider,
  LlmStopReason,
  LlmToolCall,
  LlmToolDefinition,
} from './llm-provider.interface';

export const ANTHROPIC_PROVIDER_KEY = 'anthropic';
export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5';

export function toAnthropicTools(tools: LlmToolDefinition[] | undefined): Anthropic.Tool[] {
  return (tools ?? []).map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: {
      type: 'object',
      properties: tool.inputSchema.properties,
      required: tool.inputSchema.required ?? [],
    },
  }));
}

// Tool results travel in a user turn with tool_result blocks that reference the tool_use ids
// of the preceding assistant turn, which is the shape the Messages API expects.
export function toAnthropicMessages(messages: LlmMessage[]): Anthropic.MessageParam[] {
  const mapped: Anthropic.MessageParam[] = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      const blocks: Anthropic.ToolResultBlockParam[] = (message.toolResults ?? []).map((r) => ({
        type: 'tool_result',
        tool_use_id: r.toolCallId,
        content: r.content,
        is_error: r.isError ?? false,
      }));
      mapped.push({ role: 'user', content: blocks });
      continue;
    }
    if (message.role === 'assistant' && message.toolCalls && message.toolCalls.length > 0) {
      const blocks: Anthropic.ContentBlockParam[] = [];
      if (message.content.trim().length > 0) {
        blocks.push({ type: 'text', text: message.content });
      }
      for (const call of message.toolCalls) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.input });
      }
      mapped.push({ role: 'assistant', content: blocks });
      continue;
    }
    mapped.push({ role: message.role, content: message.content || '(empty)' });
  }
  return mapped;
}

export function toAnthropicRequest(
  request: LlmChatRequest,
): Anthropic.MessageCreateParamsNonStreaming {
  const params: Anthropic.MessageCreateParamsNonStreaming = {
    model: request.model,
    max_tokens: request.maxOutputTokens,
    system: request.system,
    messages: toAnthropicMessages(request.messages),
  };
  if (request.tools && request.tools.length > 0) {
    params.tools = toAnthropicTools(request.tools);
  }
  if (request.temperature !== undefined) {
    params.temperature = request.temperature;
  }
  return params;
}

export function fromAnthropicResponse(message: Anthropic.Message): LlmChatResponse {
  const textParts: string[] = [];
  const toolCalls: LlmToolCall[] = [];
  for (const block of message.content) {
    if (block.type === 'text') {
      textParts.push(block.text);
    } else if (block.type === 'tool_use') {
      const input = block.input;
      toolCalls.push({
        id: block.id,
        name: block.name,
        input:
          typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {},
      });
    }
  }
  return {
    text: textParts.join('\n').trim(),
    toolCalls,
    stopReason: mapStopReason(message.stop_reason),
    usage: {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    },
  };
}

function mapStopReason(reason: Anthropic.Message['stop_reason']): LlmStopReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'end_turn';
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
      return 'max_tokens';
    case 'refusal':
      return 'refusal';
    default:
      return 'other';
  }
}

export class AnthropicProvider implements LlmProvider {
  readonly key = ANTHROPIC_PROVIDER_KEY;
  private readonly client: Anthropic;

  // Retries are handled by the queue so the SDK is told not to retry on its own.
  constructor(apiKey: string, client?: Anthropic) {
    this.client = client ?? new Anthropic({ apiKey, maxRetries: 0, timeout: 60_000 });
  }

  async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
    try {
      const message = await this.client.messages.create(toAnthropicRequest(request));
      return fromAnthropicResponse(message);
    } catch (error) {
      throw toLlmProviderError(this.key, error);
    }
  }
}
