import { LlmMessage, LlmToolResult } from '../llm/llm-provider.interface';

export const CUSTOMER_TAG = 'customer_message';
export const KNOWLEDGE_TAG = 'knowledge_base';
export const TOOL_OUTPUT_TAG = 'tool_output';
export const MAX_TOOL_RESULT_CHARS = 2000;

const TAGS = [CUSTOMER_TAG, KNOWLEDGE_TAG, TOOL_OUTPUT_TAG, 'passage'];
const TAG_PATTERN = new RegExp(`</?\\s*(${TAGS.join('|')})\\b[^>]*>`, 'gi');

// Untrusted text must not be able to close the data section it sits in and continue as if it
// were an instruction, so any of our delimiter tags inside it are defanged.
export function neutralizeDelimiters(text: string): string {
  return text.replace(TAG_PATTERN, (tag) => tag.replace(/</g, '(').replace(/>/g, ')'));
}

function attribute(value: string): string {
  return value.replace(/["<>\n\r]/g, ' ').slice(0, 120);
}

export function wrapUntrusted(
  tag: string,
  content: string,
  attributes: Record<string, string> = {},
): string {
  const attrs = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${attribute(value)}"`)
    .join('');
  return `<${tag}${attrs}>\n${neutralizeDelimiters(content)}\n</${tag}>`;
}

export function unwrapUntrusted(text: string): string {
  const match = text.match(/^<([a-z_]+)[^>]*>\n([\s\S]*)\n<\/\1>$/);
  return match && TAGS.includes(match[1]) ? match[2] : text;
}

export function truncateForModel(text: string, limit = MAX_TOOL_RESULT_CHARS): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}...[truncated]`;
}

// Customer turns are wrapped; assistant turns are the agent's own words and stay as they are.
export function wrapCustomerTurns(messages: LlmMessage[]): LlmMessage[] {
  return messages.map((message) =>
    message.role === 'user'
      ? { ...message, content: wrapUntrusted(CUSTOMER_TAG, message.content) }
      : message,
  );
}

export function wrapToolResults(results: LlmToolResult[]): LlmToolResult[] {
  return results.map((result) => ({
    ...result,
    content: wrapUntrusted(TOOL_OUTPUT_TAG, truncateForModel(result.content), {
      tool: result.name,
    }),
  }));
}
