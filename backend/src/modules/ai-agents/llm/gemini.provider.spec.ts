import { GeminiEmbeddingsProvider, GeminiProvider } from './gemini.provider';
import { LlmProviderError } from './llm-errors';
import { HttpClientService } from '../../../infra/http/http-client.service';
import { CONTRACT_REQUEST, networkError, respond } from './provider-contract.fixtures';

type HttpMock = HttpClientService & { requestJson: jest.Mock };
const httpMock = (): HttpMock => ({ requestJson: jest.fn() }) as unknown as HttpMock;

async function failure(promise: Promise<unknown>): Promise<LlmProviderError> {
  try {
    await promise;
  } catch (error) {
    return error as LlmProviderError;
  }
  throw new Error('expected failure');
}

describe('Gemini provider contract', () => {
  let http: HttpMock;
  let provider: GeminiProvider;

  beforeEach(() => {
    http = httpMock();
    provider = new GeminiProvider('g-key', http);
  });

  it('sends generateContent with function declarations and the function response round trip', async () => {
    http.requestJson.mockResolvedValue(
      respond(200, {
        candidates: [
          {
            content: {
              parts: [
                { text: 'Shipped.' },
                { functionCall: { name: 'fetch_order', args: { orderId: '9' } } },
              ],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 4 },
      }),
    );
    const response = await provider.chat(CONTRACT_REQUEST);
    const [url, options] = http.requestJson.mock.calls[0];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent',
    );
    expect(options).toMatchObject({
      method: 'POST',
      headers: { 'x-goog-api-key': 'g-key' },
      retries: 0,
    });
    expect(options.body).toEqual({
      systemInstruction: { parts: [{ text: 'You are Ava.' }] },
      contents: [
        { role: 'user', parts: [{ text: 'Where is order 7?' }] },
        {
          role: 'model',
          parts: [
            { text: 'Checking.' },
            { functionCall: { name: 'fetch_order', args: { orderId: '7' } } },
          ],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: 'fetch_order',
                response: { result: '{"status":"shipped"}', isError: false },
              },
            },
          ],
        },
      ],
      generationConfig: { maxOutputTokens: 256, temperature: 0.2 },
      tools: [
        {
          functionDeclarations: [
            {
              name: 'fetch_order',
              description: 'Fetch an order',
              parameters: {
                type: 'object',
                properties: { orderId: { type: 'string', description: 'Order number' } },
                required: ['orderId'],
              },
            },
          ],
        },
      ],
    });
    expect(response).toEqual({
      text: 'Shipped.',
      toolCalls: [{ id: 'fetch_order-1', name: 'fetch_order', input: { orderId: '9' } }],
      stopReason: 'tool_use',
      usage: { inputTokens: 30, outputTokens: 4 },
    });
  });

  it.each([
    [429, true],
    [500, true],
    [400, false],
    [403, false],
  ])('classifies HTTP %i as retryable=%s', async (status, retryable) => {
    http.requestJson.mockResolvedValue(respond(status, { error: { message: 'nope' } }));
    const error = await failure(provider.chat(CONTRACT_REQUEST));
    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.retryable).toBe(retryable);
    expect(error.details).toMatchObject({ provider: 'gemini', status });
    expect(JSON.stringify(error.details)).not.toContain('g-key');
  });

  it('treats network failures and empty candidate lists sensibly', async () => {
    http.requestJson.mockRejectedValueOnce(networkError());
    expect((await failure(provider.chat(CONTRACT_REQUEST))).retryable).toBe(true);
    http.requestJson.mockResolvedValueOnce(respond(200, { candidates: [] }));
    expect((await failure(provider.chat(CONTRACT_REQUEST))).retryable).toBe(false);
  });

  it('batches embeddings with the configured dimensionality', async () => {
    const embeddings = new GeminiEmbeddingsProvider('g-key', http);
    http.requestJson.mockResolvedValue(
      respond(200, { embeddings: [{ values: [1] }, { values: [2] }] }),
    );
    expect(await embeddings.embed(['a', 'b'])).toEqual([[1], [2]]);
    const [url, options] = http.requestJson.mock.calls[0];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents',
    );
    expect(options.body).toEqual({
      requests: [
        {
          model: 'models/gemini-embedding-001',
          content: { parts: [{ text: 'a' }] },
          outputDimensionality: 768,
        },
        {
          model: 'models/gemini-embedding-001',
          content: { parts: [{ text: 'b' }] },
          outputDimensionality: 768,
        },
      ],
    });
    http.requestJson.mockResolvedValue(respond(503, {}));
    expect((await failure(embeddings.embed(['a']))).retryable).toBe(true);
  });
});
