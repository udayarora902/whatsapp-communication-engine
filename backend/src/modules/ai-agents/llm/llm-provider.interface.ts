export type JsonSchemaLiteType = 'string' | 'number' | 'boolean' | 'integer';

export interface JsonSchemaLiteProperty {
  type: JsonSchemaLiteType;
  description?: string;
  enum?: Array<string | number>;
}

export interface JsonSchemaLite {
  type: 'object';
  properties: Record<string, JsonSchemaLiteProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchemaLite;
}

export interface LlmToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface LlmToolResult {
  toolCallId: string;
  name: string;
  content: string;
  isError?: boolean;
}

// A provider neutral transcript entry. Assistant entries may carry tool calls, and a
// "tool" entry carries the results for the tool calls of the preceding assistant entry.
export interface LlmMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: LlmToolCall[];
  toolResults?: LlmToolResult[];
}

export interface LlmChatRequest {
  model: string;
  system: string;
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  maxOutputTokens: number;
  temperature?: number;
}

export type LlmStopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmChatResponse {
  text: string;
  toolCalls: LlmToolCall[];
  stopReason: LlmStopReason;
  usage: LlmUsage;
}

export interface LlmProvider {
  readonly key: string;
  chat(request: LlmChatRequest): Promise<LlmChatResponse>;
}

export interface EmbeddingsProvider {
  readonly key: string;
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<number[][]>;
}

export function toolResultMessage(results: LlmToolResult[]): LlmMessage {
  return { role: 'tool', content: '', toolResults: results };
}
