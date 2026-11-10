import { HttpClientService } from '../../../infra/http/http-client.service';
import { LlmProviderError, isRetryableStatus, toLlmProviderError } from './llm-errors';
import {
  EmbeddingsProvider,
  LlmChatRequest,
  LlmChatResponse,
  LlmMessage,
  LlmProvider,
  LlmStopReason,
  LlmToolCall,
} from './llm-provider.interface';

export const OPENAI_PROVIDER_KEY = 'openai';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small';
const OPENAI_BASE_URL = 'https://api.openai.com/v1';

interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

interface OpenAiChatResponse {
  choices: Array<{
    message: { content: string | null; tool_calls?: OpenAiToolCall[] };
    finish_reason: string;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

export function toOpenAiMessages(system: string, messages: LlmMessage[]): OpenAiChatMessage[] {
  const out: OpenAiChatMessage[] = [{ role: 'system', content: system }];
  for (const message of messages) {
    if (message.role === 'tool') {
      for (const result of message.toolResults ?? []) {
        out.push({ role: 'tool', tool_call_id: result.toolCallId, content: result.content });
      }
      continue;
    }
    if (message.role === 'assistant' && message.toolCalls && message.toolCalls.length > 0) {
      out.push({
        role: 'assistant',
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.input) },
        })),
      });
      continue;
    }
    out.push({ role: message.role, content: message.content });
  }
  return out;
}

function parseToolCalls(calls: OpenAiToolCall[] | undefined): LlmToolCall[] {
  return (calls ?? []).map((call) => {
    let input: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(call.function.arguments || '{}') as unknown;
      input =
        typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
    } catch {
      input = {};
    }
    return { id: call.id, name: call.function.name, input };
  });
}

function mapFinishReason(reason: string, hasToolCalls: boolean): LlmStopReason {
  if (hasToolCalls || reason === 'tool_calls') {
    return 'tool_use';
  }
  if (reason === 'length') {
    return 'max_tokens';
  }
  if (reason === 'content_filter') {
    return 'refusal';
  }
  return reason === 'stop' ? 'end_turn' : 'other';
}

export class OpenAiProvider implements LlmProvider {
  readonly key = OPENAI_PROVIDER_KEY;

  constructor(
    private readonly apiKey: string,
    private readonly http: HttpClientService,
  ) {}

  async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
    const body: Record<string, unknown> = {
      model: request.model,
      messages: toOpenAiMessages(request.system, request.messages),
      max_completion_tokens: request.maxOutputTokens,
    };
    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }
    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: {
            type: 'object',
            properties: tool.inputSchema.properties,
            required: tool.inputSchema.required ?? [],
          },
        },
      }));
    }
    let response;
    try {
      response = await this.http.requestJson<OpenAiChatResponse>(
        `${OPENAI_BASE_URL}/chat/completions`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${this.apiKey}` },
          body,
          timeoutMs: 60_000,
          retries: 0,
        },
      );
    } catch (error) {
      throw toLlmProviderError(this.key, error);
    }
    if (response.status >= 400 || !response.body?.choices?.length) {
      throw new LlmProviderError('openai request failed', isRetryableStatus(response.status), {
        provider: this.key,
        status: response.status,
        reason: response.body?.error?.message?.slice(0, 300),
      });
    }
    const choice = response.body.choices[0];
    const toolCalls = parseToolCalls(choice.message.tool_calls);
    return {
      text: (choice.message.content ?? '').trim(),
      toolCalls,
      stopReason: mapFinishReason(choice.finish_reason, toolCalls.length > 0),
      usage: {
        inputTokens: response.body.usage?.prompt_tokens ?? 0,
        outputTokens: response.body.usage?.completion_tokens ?? 0,
      },
    };
  }
}

interface OpenAiEmbeddingResponse {
  data?: Array<{ index: number; embedding: number[] }>;
  error?: { message?: string };
}

export class OpenAiEmbeddingsProvider implements EmbeddingsProvider {
  readonly key = OPENAI_PROVIDER_KEY;
  readonly model = OPENAI_EMBEDDING_MODEL;
  readonly dimensions = 1536;

  constructor(
    private readonly apiKey: string,
    private readonly http: HttpClientService,
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }
    let response;
    try {
      response = await this.http.requestJson<OpenAiEmbeddingResponse>(
        `${OPENAI_BASE_URL}/embeddings`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${this.apiKey}` },
          body: { model: this.model, input: texts },
          timeoutMs: 60_000,
          retries: 1,
        },
      );
    } catch (error) {
      throw toLlmProviderError(this.key, error);
    }
    if (response.status >= 400 || !response.body?.data) {
      throw new LlmProviderError('openai embeddings failed', isRetryableStatus(response.status), {
        provider: this.key,
        status: response.status,
        reason: response.body?.error?.message?.slice(0, 300),
      });
    }
    return [...response.body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }
}
