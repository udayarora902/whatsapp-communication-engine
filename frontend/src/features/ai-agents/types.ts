// Narrow views of backend/src/modules/ai-agents and knowledge-base responses.

export const PROVIDERS = ['anthropic', 'openai', 'gemini', 'mock'] as const;
export type Provider = (typeof PROVIDERS)[number];

export interface ResponseRules {
  allowedTopics?: string[];
  forbiddenTopics?: string[];
  mustIncludeDisclaimer?: string;
  maxMessageLength?: number;
  fallbackMessage?: string;
}

export interface EscalationRules {
  keywords?: string[];
  onToolFailure?: boolean;
  afterTurns?: number;
  onLowConfidence?: boolean;
  teamId?: string;
}

export interface AgentSettings {
  autoHandleNewConversations?: boolean;
  channelIds?: string[];
  greeting?: string;
  monthlyBudgetMicros?: number;
  redactPii?: boolean;
}

export interface Agent {
  id: string;
  name: string;
  description: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED';
  provider: string;
  model: string;
  instructions: string;
  personality: string | null;
  language: string;
  temperature: number;
  maxOutputTokens: number;
  maxTurnsPerConversation: number;
  responseRules: ResponseRules;
  escalationRules: EscalationRules;
  knowledgeSourceIds: string[];
  settings: AgentSettings;
  createdAt: string;
  updatedAt: string;
}

export interface AgentTool {
  id: string;
  toolKey: string;
  name: string;
  description: string;
  config: Record<string, unknown>;
  permissions: string[];
  isEnabled: boolean;
  hasSecrets: boolean;
}

export interface AgentWithTools extends Agent {
  tools: AgentTool[];
}

export interface ToolCatalogEntry {
  key: string;
  description: string;
  requiredPermissions: string[];
  requiresConversation: boolean;
  configKeys: string[];
  implicit: boolean;
}

export interface ToolCall {
  name: string;
  input: Record<string, unknown>;
  output: string;
  durationMs: number;
  ok: boolean;
  error?: string;
}

export interface RetrievedChunk {
  chunkId: string;
  sourceId: string | null;
  sourceName: string | null;
  index: number | null;
  content: string | null;
  score?: number;
  missing?: boolean;
}

export interface PlaygroundResult {
  runId: string;
  reply: string;
  escalated: boolean;
  escalationReason: string | null;
  toolCalls: ToolCall[];
  retrievedChunks: RetrievedChunk[];
  usage: { inputTokens: number; outputTokens: number };
  costMicros: number;
}

export interface AiRun {
  id: string;
  status: 'RUNNING' | 'COMPLETED' | 'ESCALATED' | 'FAILED';
  conversationId: string | null;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
  toolCalls: ToolCall[];
  outcome: string | null;
  error: string | null;
  latencyMs: number | null;
  createdAt: string;
}

export interface AiRunDetail extends AiRun {
  retrievedChunks: RetrievedChunk[];
}

export interface AgentMetrics {
  totalRuns: number;
  byStatus: Record<AiRun['status'], number>;
  escalationRate: number;
  averageLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
}

export interface FeedbackSummary {
  up: number;
  down: number;
  total: number;
  positiveRate: number | null;
  recent: Array<{ id: string; runId: string; rating: string | null; comment: string | null; createdAt: string }>;
}

export type SourceType = 'TEXT' | 'MARKDOWN' | 'FAQ' | 'URL' | 'PDF' | 'DOCX';
export type SourceStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';

export interface KnowledgeSource {
  id: string;
  name: string;
  type: SourceType;
  status: SourceStatus;
  url: string | null;
  chunkCount: number;
  error: string | null;
  indexedAt: string | null;
  createdAt: string;
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

// Budgets are stored in micros of a US dollar.
export function formatUsdMicros(micros: number | null | undefined): string {
  const usd = (micros ?? 0) / 1_000_000;
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'USD', maximumFractionDigits: usd < 1 ? 4 : 2 }).format(usd);
}
