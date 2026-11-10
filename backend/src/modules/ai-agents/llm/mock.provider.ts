import { createHash } from 'node:crypto';
import {
  EmbeddingsProvider,
  LlmChatRequest,
  LlmChatResponse,
  LlmMessage,
  LlmProvider,
} from './llm-provider.interface';
import { unwrapUntrusted } from '../runner/untrusted-content';

export const MOCK_PROVIDER_KEY = 'mock';
export const MOCK_MODEL = 'mock-v1';
export const MOCK_EMBEDDING_DIMENSIONS = 64;

export function extractSourceTitles(system: string): string[] {
  const titles = new Set<string>();
  for (const match of system.matchAll(/\[Source: ([^\]]+)\]/g)) {
    titles.add(match[1].trim());
  }
  return Array.from(titles);
}

function lastMessage(messages: LlmMessage[]): LlmMessage | undefined {
  return messages[messages.length - 1];
}

function lastUserText(messages: LlmMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      return unwrapUntrusted(messages[i].content);
    }
  }
  return '';
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

// Deterministic stand in for a real model so e2e tests can exercise the full pipeline,
// including tool calls and escalation, without network access.
export class MockLlmProvider implements LlmProvider {
  readonly key = MOCK_PROVIDER_KEY;

  async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
    const inputTokens = estimateTokens(
      request.system + request.messages.map((m) => m.content).join(' '),
    );
    const respond = (text: string): LlmChatResponse => ({
      text,
      toolCalls: [],
      stopReason: 'end_turn',
      usage: { inputTokens, outputTokens: estimateTokens(text) },
    });
    const last = lastMessage(request.messages);
    if (last?.role === 'tool') {
      const summary = (last.toolResults ?? [])
        .map((r) => `${r.name}: ${r.isError ? 'failed' : unwrapUntrusted(r.content).slice(0, 200)}`)
        .join('; ');
      return respond(`Here is what I found. ${summary}`);
    }
    const userText = lastUserText(request.messages);
    const lower = userText.toLowerCase();
    const toolNames = new Set((request.tools ?? []).map((t) => t.name));
    if (lower.includes('human')) {
      return respond('I will connect you with a human agent now. ESCALATE');
    }
    if (lower.includes('order') && toolNames.has('fetch_order')) {
      const match = userText.match(/\d+/);
      return {
        text: '',
        toolCalls: [
          { id: 'mock-call-1', name: 'fetch_order', input: { orderId: match ? match[0] : '123' } },
        ],
        stopReason: 'tool_use',
        usage: { inputTokens, outputTokens: 12 },
      };
    }
    if (lower.includes('contact') && toolNames.has('get_contact')) {
      return {
        text: '',
        toolCalls: [{ id: 'mock-call-1', name: 'get_contact', input: {} }],
        stopReason: 'tool_use',
        usage: { inputTokens, outputTokens: 8 },
      };
    }
    const titles = extractSourceTitles(request.system);
    if (titles.length > 0) {
      return respond(
        `Based on our knowledge base (Sources: ${titles.join(', ')}), here is the answer to "${userText}".`,
      );
    }
    return respond(`Thanks for your message: "${userText}". I do not have that information yet.`);
  }
}

// Hash based embeddings keep identical texts identical and give lexically similar texts
// overlapping dimensions, which is enough for ranking tests.
export class MockEmbeddingsProvider implements EmbeddingsProvider {
  readonly key = MOCK_PROVIDER_KEY;
  readonly model = 'mock-embedding-64';
  readonly dimensions = MOCK_EMBEDDING_DIMENSIONS;

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embedOne(text));
  }

  embedOne(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    const tokens = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    for (const token of tokens) {
      const digest = createHash('sha256').update(token).digest();
      const index = digest.readUInt16BE(0) % this.dimensions;
      const sign = digest[2] % 2 === 0 ? 1 : -1;
      vector[index] += sign;
    }
    const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
    if (norm === 0) {
      vector[0] = 1;
      return vector;
    }
    return vector.map((v) => v / norm);
  }
}
