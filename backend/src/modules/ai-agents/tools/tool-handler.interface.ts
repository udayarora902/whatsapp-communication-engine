import { ToolKey } from './tool-catalog';

export interface ToolExecutionContext {
  organizationId: string;
  agentId: string;
  runId: string;
  knowledgeSourceIds: string[];
  conversationId?: string;
  contactId?: string;
  channelId?: string;
  config: Record<string, unknown>;
}

export interface ToolHandler {
  readonly key: ToolKey;
  execute(input: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown>;
}

export interface ToolExecutionRecord {
  name: string;
  input: Record<string, unknown>;
  output: string;
  durationMs: number;
  ok: boolean;
  error?: string;
}

export class ToolExecutionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ToolExecutionError';
  }
}

export function configString(config: Record<string, unknown>, key: string): string | undefined {
  const value = config[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function configStringArray(config: Record<string, unknown>, key: string): string[] {
  const value = config[key];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}
