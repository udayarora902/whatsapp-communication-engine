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

export const GEMINI_PROVIDER_KEY = 'gemini';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

interface GeminiPart {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  error?: { message?: string };
}

// Gemini has no tool call ids, so the call name doubles as the correlation key. The tool
// result message keeps the name for exactly this reason.
export function toGeminiContents(messages: LlmMessage[]): GeminiContent[] {
  const contents: GeminiContent[] = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      contents.push({
        role: 'user',
        parts: (message.toolResults ?? []).map((r) => ({
          functionResponse: {
            name: r.name,
            response: { result: r.content, isError: r.isError ?? false },
          },
        })),
      });
      continue;
    }
    if (message.role === 'assistant') {
      const parts: GeminiPart[] = [];
      if (message.content.trim().length > 0) {
        parts.push({ text: message.content });
      }
      for (const call of message.toolCalls ?? []) {
        parts.push({ functionCall: { name: call.name, args: call.input } });
      }
      contents.push({ role: 'model', parts: parts.length > 0 ? parts : [{ text: '(empty)' }] });
      continue;
    }
    contents.push({ role: 'user', parts: [{ text: message.content || '(empty)' }] });
  }
  return contents;
}

function mapFinishReason(reason: string | undefined, hasToolCalls: boolean): LlmStopReason {
  if (hasToolCalls) {
    return 'tool_use';
  }
  if (reason === 'MAX_TOKENS') {
    return 'max_tokens';
  }
  if (reason === 'SAFETY' || reason === 'PROHIBITED_CONTENT') {
    return 'refusal';
  }
  return reason === 'STOP' ? 'end_turn' : 'other';
}

export class GeminiProvider implements LlmProvider {
  readonly key = GEMINI_PROVIDER_KEY;

  constructor(
    private readonly apiKey: string,
    private readonly http: HttpClientService,
  ) {}

  async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: toGeminiContents(request.messages),
      generationConfig: {
        maxOutputTokens: request.maxOutputTokens,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      },
    };
    if (request.tools && request.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: {
              type: 'object',
              properties: tool.inputSchema.properties,
              required: tool.inputSchema.required ?? [],
            },
          })),
        },
      ];
    }
    const url = `${GEMINI_BASE_URL}/models/${encodeURIComponent(request.model)}:generateContent`;
    let response;
    try {
      response = await this.http.requestJson<GeminiResponse>(url, {
        method: 'POST',
        headers: { 'x-goog-api-key': this.apiKey },
        body,
        timeoutMs: 60_000,
        retries: 0,
      });
    } catch (error) {
      throw toLlmProviderError(this.key, error);
    }
    if (response.status >= 400 || !response.body?.candidates?.length) {
      throw new LlmProviderError('gemini request failed', isRetryableStatus(response.status), {
        provider: this.key,
        status: response.status,
        reason: response.body?.error?.message?.slice(0, 300),
      });
    }
    const candidate = response.body.candidates[0];
    const textParts: string[] = [];
    const toolCalls: LlmToolCall[] = [];
    let counter = 0;
    for (const part of candidate.content?.parts ?? []) {
      if (part.text) {
        textParts.push(part.text);
      }
      if (part.functionCall) {
        counter += 1;
        toolCalls.push({
          id: `${part.functionCall.name}-${counter}`,
          name: part.functionCall.name,
          input: part.functionCall.args ?? {},
        });
      }
    }
    return {
      text: textParts.join('\n').trim(),
      toolCalls,
      stopReason: mapFinishReason(candidate.finishReason, toolCalls.length > 0),
      usage: {
        inputTokens: response.body.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: response.body.usageMetadata?.candidatesTokenCount ?? 0,
      },
    };
  }
}

interface GeminiEmbedResponse {
  embeddings?: Array<{ values: number[] }>;
  error?: { message?: string };
}

export class GeminiEmbeddingsProvider implements EmbeddingsProvider {
  readonly key = GEMINI_PROVIDER_KEY;
  readonly model = GEMINI_EMBEDDING_MODEL;
  readonly dimensions = 768;

  constructor(
    private readonly apiKey: string,
    private readonly http: HttpClientService,
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }
    const model = `models/${this.model}`;
    const url = `${GEMINI_BASE_URL}/${model}:batchEmbedContents`;
    let response;
    try {
      response = await this.http.requestJson<GeminiEmbedResponse>(url, {
        method: 'POST',
        headers: { 'x-goog-api-key': this.apiKey },
        body: {
          requests: texts.map((text) => ({
            model,
            content: { parts: [{ text }] },
            outputDimensionality: this.dimensions,
          })),
        },
        timeoutMs: 60_000,
        retries: 1,
      });
    } catch (error) {
      throw toLlmProviderError(this.key, error);
    }
    if (response.status >= 400 || !response.body?.embeddings) {
      throw new LlmProviderError('gemini embeddings failed', isRetryableStatus(response.status), {
        provider: this.key,
        status: response.status,
        reason: response.body?.error?.message?.slice(0, 300),
      });
    }
    return response.body.embeddings.map((e) => e.values);
  }
}
