import Anthropic from '@anthropic-ai/sdk';
import { fromAnthropicResponse, toAnthropicRequest } from './anthropic.provider';

describe('Anthropic request mapping', () => {
  it('maps tools and tool result messages into the Messages API shape', () => {
    const params = toAnthropicRequest({
      model: 'claude-sonnet-5-5',
      system: 'You are helpful',
      maxOutputTokens: 512,
      temperature: 0.2,
      tools: [
        {
          name: 'fetch_order',
          description: 'Fetch an order',
          inputSchema: {
            type: 'object',
            properties: { orderId: { type: 'string' } },
            required: ['orderId'],
          },
        },
      ],
      messages: [
        { role: 'user', content: 'Where is order 1?' },
        {
          role: 'assistant',
          content: 'Checking.',
          toolCalls: [{ id: 'toolu_1', name: 'fetch_order', input: { orderId: '1' } }],
        },
        {
          role: 'tool',
          content: '',
          toolResults: [
            { toolCallId: 'toolu_1', name: 'fetch_order', content: '{"status":"shipped"}' },
          ],
        },
      ],
    });
    expect(params.model).toBe('claude-sonnet-5-5');
    expect(params.max_tokens).toBe(512);
    expect(params.temperature).toBe(0.2);
    expect(params.tools).toEqual([
      {
        name: 'fetch_order',
        description: 'Fetch an order',
        input_schema: {
          type: 'object',
          properties: { orderId: { type: 'string' } },
          required: ['orderId'],
        },
      },
    ]);
    expect(params.messages).toHaveLength(3);
    expect(params.messages[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'text', text: 'Checking.' },
        { type: 'tool_use', id: 'toolu_1', name: 'fetch_order', input: { orderId: '1' } },
      ],
    });
    expect(params.messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'toolu_1',
          content: '{"status":"shipped"}',
          is_error: false,
        },
      ],
    });
  });

  it('omits tools when none are provided', () => {
    const params = toAnthropicRequest({
      model: 'claude-sonnet-5-5',
      system: 's',
      maxOutputTokens: 10,
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(params.tools).toBeUndefined();
  });

  it('parses text, tool_use blocks, stop reason and usage from a response', () => {
    const message = {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-sonnet-5-5',
      stop_reason: 'tool_use',
      stop_sequence: null,
      content: [
        { type: 'text', text: 'Let me check.', citations: null },
        { type: 'tool_use', id: 'toolu_2', name: 'fetch_order', input: { orderId: '9' } },
      ],
      usage: { input_tokens: 40, output_tokens: 15 },
    } as unknown as Anthropic.Message;
    const parsed = fromAnthropicResponse(message);
    expect(parsed.text).toBe('Let me check.');
    expect(parsed.toolCalls).toEqual([
      { id: 'toolu_2', name: 'fetch_order', input: { orderId: '9' } },
    ]);
    expect(parsed.stopReason).toBe('tool_use');
    expect(parsed.usage).toEqual({ inputTokens: 40, outputTokens: 15 });
  });
});
