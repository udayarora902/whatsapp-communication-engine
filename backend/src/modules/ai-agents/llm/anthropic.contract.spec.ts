import Anthropic from '@anthropic-ai/sdk';
import { AnthropicProvider } from './anthropic.provider';
import { LlmProviderError } from './llm-errors';
import { CONTRACT_REQUEST } from './provider-contract.fixtures';

function clientWith(create: jest.Mock): Anthropic {
  return { messages: { create } } as unknown as Anthropic;
}

async function failure(promise: Promise<unknown>): Promise<LlmProviderError> {
  try {
    await promise;
  } catch (error) {
    return error as LlmProviderError;
  }
  throw new Error('expected failure');
}

describe('Anthropic provider contract', () => {
  it('calls messages.create with the mapped request and maps the response', async () => {
    const create = jest.fn().mockResolvedValue({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'test-model',
      stop_reason: 'end_turn',
      stop_sequence: null,
      content: [{ type: 'text', text: 'It shipped yesterday.', citations: null }],
      usage: { input_tokens: 70, output_tokens: 6 },
    });
    const provider = new AnthropicProvider('sk-ant-test', clientWith(create));
    const response = await provider.chat(CONTRACT_REQUEST);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({
      model: 'test-model',
      max_tokens: 256,
      system: 'You are Ava.',
      temperature: 0.2,
      tools: [
        {
          name: 'fetch_order',
          description: 'Fetch an order',
          input_schema: {
            type: 'object',
            properties: { orderId: { type: 'string', description: 'Order number' } },
            required: ['orderId'],
          },
        },
      ],
      messages: [
        { role: 'user', content: 'Where is order 7?' },
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Checking.' },
            { type: 'tool_use', id: 'call_1', name: 'fetch_order', input: { orderId: '7' } },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'call_1',
              content: '{"status":"shipped"}',
              is_error: false,
            },
          ],
        },
      ],
    });
    expect(response).toEqual({
      text: 'It shipped yesterday.',
      toolCalls: [],
      stopReason: 'end_turn',
      usage: { inputTokens: 70, outputTokens: 6 },
    });
  });

  it.each([
    [429, 'rate_limit_error', true],
    [500, 'api_error', true],
    [529, 'overloaded_error', true],
    [400, 'invalid_request_error', false],
    [401, 'authentication_error', false],
  ])('classifies SDK status %i (%s) as retryable=%s', async (status, type, retryable) => {
    const sdkError = Anthropic.APIError.generate(
      status,
      { type: 'error', error: { type, message: 'boom' } },
      'boom',
      new Headers(),
    );
    const provider = new AnthropicProvider(
      'sk-ant-test',
      clientWith(jest.fn().mockRejectedValue(sdkError)),
    );
    const error = await failure(provider.chat(CONTRACT_REQUEST));
    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.retryable).toBe(retryable);
    expect(error.details).toMatchObject({ provider: 'anthropic', status });
    expect(JSON.stringify(error.details)).not.toContain('sk-ant-test');
  });

  it('treats connection errors and timeouts as retryable', async () => {
    for (const sdkError of [
      new Anthropic.APIConnectionError({ message: 'socket hang up' }),
      new Anthropic.APIConnectionTimeoutError(),
    ]) {
      const provider = new AnthropicProvider(
        'k',
        clientWith(jest.fn().mockRejectedValue(sdkError)),
      );
      const error = await failure(provider.chat(CONTRACT_REQUEST));
      expect(error.retryable).toBe(true);
      expect(error.details).toMatchObject({ provider: 'anthropic', status: undefined });
    }
  });
});
