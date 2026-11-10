import { Injectable, Logger } from '@nestjs/common';
import { AiAgentTool } from '@prisma/client';
import { LlmToolCall, LlmToolDefinition, LlmToolResult } from '../llm/llm-provider.interface';
import { isJsonSchemaLite, validateJsonSchemaLite } from './json-schema-lite';
import {
  AddTagHandler,
  GetContactHandler,
  UpdateContactAttributeHandler,
} from './handlers/contact.handlers';
import { EscalateToHumanHandler } from './handlers/escalate.handler';
import {
  CheckInventoryHandler,
  FetchOrderHandler,
  FetchShippingStatusHandler,
  HttpRequestHandler,
} from './handlers/http-tools.handler';
import { SearchKnowledgeHandler } from './handlers/search-knowledge.handler';
import { CreateTicketHandler } from './handlers/ticket.handler';
import {
  TOOL_CATALOG,
  ToolCatalogEntry,
  getCatalogEntry,
  missingPermissions,
} from './tool-catalog';
import {
  ToolExecutionContext,
  ToolExecutionError,
  ToolExecutionRecord,
  ToolHandler,
} from './tool-handler.interface';

export const TOOL_TIMEOUT_MS = 10_000;
export const TOOL_OUTPUT_LIMIT_BYTES = 2048;

export interface ToolExecutionOutcome {
  record: ToolExecutionRecord;
  result: LlmToolResult;
}

export type RunContext = Omit<ToolExecutionContext, 'config'>;

// Tool rows carry the tenant configuration and granted permissions; the catalog carries the
// behaviour. search_knowledge is implicit and runs for every agent without a row.
export function toLlmToolDefinitions(rows: AiAgentTool[]): LlmToolDefinition[] {
  const definitions: LlmToolDefinition[] = [
    {
      name: TOOL_CATALOG.search_knowledge.key,
      description: TOOL_CATALOG.search_knowledge.description,
      inputSchema: TOOL_CATALOG.search_knowledge.inputSchema,
    },
  ];
  for (const row of rows) {
    const entry = getCatalogEntry(row.toolKey);
    if (!row.isEnabled || !entry || entry.key === 'search_knowledge') {
      continue;
    }
    definitions.push({
      name: entry.key,
      description: row.description || entry.description,
      inputSchema: isJsonSchemaLite(row.inputSchema) ? row.inputSchema : entry.inputSchema,
    });
  }
  return definitions;
}

export function truncateOutput(value: unknown, limit = TOOL_OUTPUT_LIMIT_BYTES): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  if (Buffer.byteLength(text, 'utf8') <= limit) {
    return text;
  }
  return `${Buffer.from(text, 'utf8')
    .subarray(0, limit - 16)
    .toString('utf8')}...[truncated]`;
}

@Injectable()
export class ToolExecutorService {
  private readonly logger = new Logger(ToolExecutorService.name);
  private readonly handlers: Map<string, ToolHandler>;

  constructor(
    searchKnowledge: SearchKnowledgeHandler,
    getContact: GetContactHandler,
    updateContactAttribute: UpdateContactAttributeHandler,
    addTag: AddTagHandler,
    fetchOrder: FetchOrderHandler,
    checkInventory: CheckInventoryHandler,
    fetchShippingStatus: FetchShippingStatusHandler,
    httpRequest: HttpRequestHandler,
    createTicket: CreateTicketHandler,
    escalate: EscalateToHumanHandler,
  ) {
    const list: ToolHandler[] = [
      searchKnowledge,
      getContact,
      updateContactAttribute,
      addTag,
      fetchOrder,
      checkInventory,
      fetchShippingStatus,
      httpRequest,
      createTicket,
      escalate,
    ];
    this.handlers = new Map(list.map((h) => [h.key, h]));
  }

  async execute(
    call: LlmToolCall,
    rows: AiAgentTool[],
    context: RunContext,
  ): Promise<ToolExecutionOutcome> {
    const started = Date.now();
    const finish = (ok: boolean, output: unknown, error?: string): ToolExecutionOutcome => {
      const outputText = truncateOutput(output);
      return {
        record: {
          name: call.name,
          input: call.input,
          output: outputText,
          durationMs: Date.now() - started,
          ok,
          error,
        },
        result: { toolCallId: call.id, name: call.name, content: outputText, isError: !ok },
      };
    };
    const entry = getCatalogEntry(call.name);
    const handler = this.handlers.get(call.name);
    if (!entry || !handler) {
      return finish(false, { error: `Unknown tool ${call.name}` }, 'UNKNOWN_TOOL');
    }
    const row = rows.find((r) => r.toolKey === call.name);
    const denied = this.authorize(entry, row, context);
    if (denied) {
      return finish(false, { error: denied.message }, denied.code);
    }
    const schema = row && isJsonSchemaLite(row.inputSchema) ? row.inputSchema : entry.inputSchema;
    const validation = validateJsonSchemaLite(schema, call.input);
    if (!validation.ok) {
      return finish(
        false,
        { error: 'Invalid tool input', details: validation.errors },
        'INVALID_INPUT',
      );
    }
    const config =
      row && typeof row.config === 'object' && row.config !== null
        ? (row.config as Record<string, unknown>)
        : {};
    try {
      const output = await this.withTimeout(
        handler.execute(validation.value, { ...context, config }),
        call.name,
      );
      return finish(true, output);
    } catch (error) {
      const code = error instanceof ToolExecutionError ? error.code : 'TOOL_FAILED';
      const message = error instanceof Error ? error.message : 'Tool failed';
      this.logger.warn(
        { tool: call.name, code, agentId: context.agentId },
        'Tool execution failed',
      );
      return finish(false, { error: message.slice(0, 500) }, code);
    }
  }

  private authorize(
    entry: ToolCatalogEntry,
    row: AiAgentTool | undefined,
    context: RunContext,
  ): { code: string; message: string } | undefined {
    if (entry.key !== 'search_knowledge') {
      if (!row || !row.isEnabled) {
        return {
          code: 'TOOL_NOT_ENABLED',
          message: `Tool ${entry.key} is not enabled for this agent`,
        };
      }
      const missing = missingPermissions(entry, row.permissions);
      if (missing.length > 0) {
        return {
          code: 'PERMISSION_DENIED',
          message: `Tool ${entry.key} lacks permissions: ${missing.join(', ')}`,
        };
      }
    }
    if (entry.requiresConversation && !context.conversationId) {
      return {
        code: 'NO_CONVERSATION',
        message: `Tool ${entry.key} is only available inside a conversation`,
      };
    }
    return undefined;
  }

  private withTimeout<T>(promise: Promise<T>, name: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new ToolExecutionError(
              'TOOL_TIMEOUT',
              `Tool ${name} timed out after ${TOOL_TIMEOUT_MS}ms`,
            ),
          ),
        TOOL_TIMEOUT_MS,
      );
    });
    return Promise.race([promise, timeout]).finally(() => {
      if (timer) {
        clearTimeout(timer);
      }
    }) as Promise<T>;
  }
}
