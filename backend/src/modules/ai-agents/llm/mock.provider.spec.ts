import { MockEmbeddingsProvider, MockLlmProvider, extractSourceTitles } from './mock.provider';
import { LlmToolDefinition } from './llm-provider.interface';

const fetchOrder: LlmToolDefinition = {
  name: 'fetch_order',
  description: 'Fetch an order',
  inputSchema: {
    type: 'object',
    properties: { orderId: { type: 'string' } },
    required: ['orderId'],
  },
};

describe('MockLlmProvider', () => {
  const provider = new MockLlmProvider();

  it('returns a fetch_order tool call with the extracted order number', async () => {
    const res = await provider.chat({
      model: 'mock-v1',
      system: '',
      messages: [{ role: 'user', content: 'Where is my order 4567?' }],
      tools: [fetchOrder],
      maxOutputTokens: 100,
    });
    expect(res.stopReason).toBe('tool_use');
    expect(res.toolCalls).toEqual([
      { id: 'mock-call-1', name: 'fetch_order', input: { orderId: '4567' } },
    ]);
  });

  it('falls back to order 123 when no number is present and ignores missing tools', async () => {
    const withTool = await provider.chat({
      model: 'mock-v1',
      system: '',
      messages: [{ role: 'user', content: 'my order please' }],
      tools: [fetchOrder],
      maxOutputTokens: 100,
    });
    expect(withTool.toolCalls[0].input).toEqual({ orderId: '123' });
    const withoutTool = await provider.chat({
      model: 'mock-v1',
      system: '',
      messages: [{ role: 'user', content: 'my order please' }],
      maxOutputTokens: 100,
    });
    expect(withoutTool.toolCalls).toHaveLength(0);
  });

  it('escalates when the user asks for a human', async () => {
    const res = await provider.chat({
      model: 'mock-v1',
      system: '',
      messages: [{ role: 'user', content: 'I want to talk to a human' }],
      maxOutputTokens: 100,
    });
    expect(res.text).toContain('ESCALATE');
  });

  it('quotes retrieved source titles from the system prompt', async () => {
    const res = await provider.chat({
      model: 'mock-v1',
      system: 'Context:\n[Source: Returns Policy]\nYou can return within 30 days.',
      messages: [{ role: 'user', content: 'Can I return a shirt?' }],
      maxOutputTokens: 100,
    });
    expect(res.text).toContain('Returns Policy');
    expect(res.usage.inputTokens).toBeGreaterThan(0);
  });

  it('summarises tool results on the follow up turn', async () => {
    const res = await provider.chat({
      model: 'mock-v1',
      system: '',
      messages: [
        { role: 'user', content: 'order 1' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'c1', name: 'fetch_order', input: {} }],
        },
        {
          role: 'tool',
          content: '',
          toolResults: [{ toolCallId: 'c1', name: 'fetch_order', content: '{"status":"shipped"}' }],
        },
      ],
      maxOutputTokens: 100,
    });
    expect(res.text).toContain('shipped');
    expect(res.stopReason).toBe('end_turn');
  });

  it('extracts unique source titles', () => {
    expect(extractSourceTitles('[Source: A]\n[Source: B]\n[Source: A]')).toEqual(['A', 'B']);
  });
});

describe('MockEmbeddingsProvider', () => {
  const provider = new MockEmbeddingsProvider();

  it('produces deterministic unit vectors of 64 dimensions', async () => {
    const [a, b] = await provider.embed(['refund policy', 'refund policy']);
    expect(a).toHaveLength(64);
    expect(a).toEqual(b);
    const norm = Math.sqrt(a.reduce((s, v) => s + v * v, 0));
    expect(norm).toBeCloseTo(1, 6);
  });

  it('gives related texts a higher similarity than unrelated texts', async () => {
    const [query, related, unrelated] = await provider.embed([
      'how do refunds work',
      'refunds work within 30 days',
      'opening hours on sunday',
    ]);
    const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i], 0);
    expect(dot(query, related)).toBeGreaterThan(dot(query, unrelated));
  });
});
