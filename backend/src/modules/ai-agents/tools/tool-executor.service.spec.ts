import { AiAgentTool } from '@prisma/client';
import { ToolExecutorService, toLlmToolDefinitions, truncateOutput } from './tool-executor.service';
import { ToolHandler } from './tool-handler.interface';

function handler(key: string, impl: () => Promise<unknown>): ToolHandler {
  return { key, execute: jest.fn(impl) } as unknown as ToolHandler;
}

function row(toolKey: string, permissions: string[], isEnabled = true): AiAgentTool {
  return {
    id: toolKey,
    agentId: 'a',
    toolKey,
    name: toolKey,
    description: '',
    inputSchema: {},
    config: {},
    permissions,
    isEnabled,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('ToolExecutorService', () => {
  const keys = [
    'search_knowledge',
    'get_contact',
    'update_contact_attribute',
    'add_tag',
    'fetch_order',
    'check_inventory',
    'fetch_shipping_status',
    'http_request',
    'create_ticket',
    'escalate_to_human',
  ];
  const handlers = keys.map((k) => handler(k, async () => ({ ok: k })));
  const executor = new (
    ToolExecutorService as unknown as new (...args: ToolHandler[]) => ToolExecutorService
  )(...handlers);
  const context = {
    organizationId: 'o',
    agentId: 'a',
    runId: 'r',
    knowledgeSourceIds: [],
    conversationId: 'c',
    contactId: 'p',
  };

  it('runs a permitted tool with valid input', async () => {
    const outcome = await executor.execute(
      { id: '1', name: 'fetch_order', input: { orderId: '9' } },
      [row('fetch_order', ['integrations:read'])],
      context,
    );
    expect(outcome.record.ok).toBe(true);
    expect(outcome.result.isError).toBe(false);
  });

  it('denies tools whose row lacks required permissions or is missing', async () => {
    const denied = await executor.execute(
      { id: '1', name: 'update_contact_attribute', input: { key: 'a', value: 'b' } },
      [row('update_contact_attribute', ['contacts:read'])],
      context,
    );
    expect(denied.record).toMatchObject({ ok: false, error: 'PERMISSION_DENIED' });
    const missing = await executor.execute(
      { id: '1', name: 'add_tag', input: { tag: 'x' } },
      [],
      context,
    );
    expect(missing.record.error).toBe('TOOL_NOT_ENABLED');
    const unknown = await executor.execute(
      { id: '1', name: 'delete_billing', input: {} },
      [],
      context,
    );
    expect(unknown.record.error).toBe('UNKNOWN_TOOL');
  });

  it('validates input before execution and blocks conversation tools in the playground', async () => {
    const invalid = await executor.execute(
      { id: '1', name: 'fetch_order', input: {} },
      [row('fetch_order', ['integrations:read'])],
      context,
    );
    expect(invalid.record.error).toBe('INVALID_INPUT');
    const noConversation = await executor.execute(
      { id: '1', name: 'get_contact', input: {} },
      [row('get_contact', ['contacts:read'])],
      { ...context, conversationId: undefined },
    );
    expect(noConversation.record.error).toBe('NO_CONVERSATION');
  });

  it('exposes search_knowledge implicitly and skips disabled tools', () => {
    const defs = toLlmToolDefinitions([row('fetch_order', [], false), row('add_tag', [])]);
    expect(defs.map((d) => d.name)).toEqual(['search_knowledge', 'add_tag']);
  });

  it('truncates output to 2 KB', () => {
    const out = truncateOutput('x'.repeat(5000));
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(2048);
    expect(out.endsWith('[truncated]')).toBe(true);
  });
});
