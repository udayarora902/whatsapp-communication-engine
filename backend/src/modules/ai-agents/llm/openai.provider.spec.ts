import { LlmProviderError } from './llm-errors';
import { OpenAiEmbeddingsProvider, OpenAiProvider } from './openai.provider';
import { HttpClientService } from '../../../infra/http/http-client.service';
import { CONTRACT_REQUEST, networkError, respond } from './provider-contract.fixtures';

type HttpMock = HttpClientService & { requestJson: jest.Mock };
const httpMock = (): HttpMock => ({ requestJson: jest.fn() }) as unknown as HttpMock;

const OK_BODY = {
  choices: [
    {
      message: {
        content: null,
        tool_calls: [
          {
            id: 'call_2',
            type: 'function',
            function: { name: 'fetch_order', arguments: '{"orderId":"8"}' },
          },
        ],
      },
      finish_reason: 'tool_calls',
    },
  ],
  usage: { prompt_tokens: 50, completion_tokens: 9 },
};

async function failure(promise: Promise<unknown>): Promise<LlmProviderError> {
  try {
    await promise;
  } catch (error) {
    return error as LlmProviderError;
  }
  throw new Error('expected failure');
}

describe('OpenAI provider contract', () => {
  let http: HttpMock;
  let provider: OpenAiProvider;

  beforeEach(() => {
    http = httpMock();
    provider = new OpenAiProvider('sk-test', http);
  });

  it('sends chat completions with tools and the tool result round trip', async () => {
    http.requestJson.mockResolvedValue(respond(200, OK_BODY));
    const response = await provider.chat(CONTRACT_REQUEST);
    const [url, options] = http.requestJson.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(options).toMatchObject({
      method: 'POST',
      headers: { authorization: 'Bearer sk-test' },
      retries: 0,
    });
    expect(options.body).toEqual({
      model: 'test-model',
      max_completion_tokens: 256,
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'You are Ava.' },
        { role: 'user', content: 'Where is order 7?' },
        {
          role: 'assistant',
          content: 'Checking.',
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: 'fetch_order', arguments: '{"orderId":"7"}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call_1', content: '{"status":"shipped"}' },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'fetch_order',
            description: 'Fetch an order',
            parameters: {
              type: 'object',
              properties: { orderId: { type: 'string', description: 'Order number' } },
              required: ['orderId'],
            },
          },
        },
      ],
    });
    expect(response).toEqual({
      text: '',
      toolCalls: [{ id: 'call_2', name: 'fetch_order', input: { orderId: '8' } }],
      stopReason: 'tool_use',
      usage: { inputTokens: 50, outputTokens: 9 },
    });
  });

  it('tolerates malformed tool arguments', async () => {
    const body = structuredClone(OK_BODY);
    body.choices[0].message.tool_calls[0].function.arguments = '{not json';
    http.requestJson.mockResolvedValue(respond(200, body));
    expect((await provider.chat(CONTRACT_REQUEST)).toolCalls[0].input).toEqual({});
  });

  it.each([
    [429, true],
    [500, true],
    [503, true],
    [400, false],
    [401, false],
  ])('classifies HTTP %i as retryable=%s without leaking the key', async (status, retryable) => {
    http.requestJson.mockResolvedValue(respond(status, { error: { message: 'boom' } }));
    const error = await failure(provider.chat(CONTRACT_REQUEST));
    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.retryable).toBe(retryable);
    expect(error.details).toMatchObject({ provider: 'openai', status, reason: 'boom' });
    expect(JSON.stringify(error.details)).not.toContain('sk-test');
  });

  it('treats network failures as retryable', async () => {
    http.requestJson.mockRejectedValue(networkError());
    const error = await failure(provider.chat(CONTRACT_REQUEST));
    expect(error.retryable).toBe(true);
    expect(error.details).toMatchObject({ provider: 'openai', status: undefined });
  });

  it('requests embeddings and restores input order', async () => {
    const embeddings = new OpenAiEmbeddingsProvider('sk-test', http);
    http.requestJson.mockResolvedValue(
      respond(200, {
        data: [
          { index: 1, embedding: [0, 1] },
          { index: 0, embedding: [1, 0] },
        ],
      }),
    );
    expect(await embeddings.embed(['a', 'b'])).toEqual([
      [1, 0],
      [0, 1],
    ]);
    const [url, options] = http.requestJson.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/embeddings');
    expect(options.body).toEqual({ model: 'text-embedding-3-small', input: ['a', 'b'] });
    expect(await embeddings.embed([])).toEqual([]);
    expect(http.requestJson).toHaveBeenCalledTimes(1);
  });

  it('classifies embedding failures', async () => {
    const embeddings = new OpenAiEmbeddingsProvider('sk-test', http);
    http.requestJson.mockResolvedValue(respond(400, { error: { message: 'bad input' } }));
    expect((await failure(embeddings.embed(['a']))).retryable).toBe(false);
    http.requestJson.mockResolvedValue(respond(429, {}));
    expect((await failure(embeddings.embed(['a']))).retryable).toBe(true);
  });
});
