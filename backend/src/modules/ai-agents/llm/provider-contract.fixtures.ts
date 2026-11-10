import { HttpResponse } from '../../../infra/http/http-client.service';
import { LlmChatRequest } from './llm-provider.interface';

// Plain data shared by the provider contract specs: one request that exercises tools, an assistant tool
// call, and the tool result round trip.
export const CONTRACT_REQUEST: LlmChatRequest = {
  model: 'test-model',
  system: 'You are Ava.',
  maxOutputTokens: 256,
  temperature: 0.2,
  tools: [
    {
      name: 'fetch_order',
      description: 'Fetch an order',
      inputSchema: {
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
      content: 'Checking.',
      toolCalls: [{ id: 'call_1', name: 'fetch_order', input: { orderId: '7' } }],
    },
    {
      role: 'tool',
      content: '',
      toolResults: [{ toolCallId: 'call_1', name: 'fetch_order', content: '{"status":"shipped"}' }],
    },
  ],
};

export function respond<T>(status: number, body: T): HttpResponse<T> {
  return { status, headers: {}, body, rawBody: JSON.stringify(body) };
}

export function networkError(): Error {
  return Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
}
