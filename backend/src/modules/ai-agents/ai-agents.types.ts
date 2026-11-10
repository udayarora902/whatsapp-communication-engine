import { Prisma } from '@prisma/client';

export interface ResponseRules {
  allowedTopics?: string[];
  forbiddenTopics?: string[];
  mustIncludeDisclaimer?: string;
  maxMessageLength: number;
  fallbackMessage: string;
}

export interface EscalationRules {
  keywords: string[];
  onToolFailure: boolean;
  afterTurns?: number;
  onLowConfidence: boolean;
  teamId?: string;
}

export interface AgentSettings {
  autoHandleNewConversations: boolean;
  channelIds?: string[];
  greeting?: string;
  // Monthly spend cap for this agent in micros of a USD; absent means unlimited.
  monthlyBudgetMicros?: number;
  redactPii: boolean;
}

export const DEFAULT_MAX_MESSAGE_LENGTH = 1000;
export const DEFAULT_FALLBACK_MESSAGE =
  'Sorry, I could not help with that right now. A member of our team will follow up shortly.';

type JsonObject = Record<string, unknown>;

function asObject(value: Prisma.JsonValue | unknown): JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items = value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  return items.length > 0 ? items : undefined;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

// Stored JSON columns are normalized on read so the rest of the code can rely on defaults.
export function normalizeResponseRules(value: Prisma.JsonValue | unknown): ResponseRules {
  const raw = asObject(value);
  const maxMessageLength =
    typeof raw.maxMessageLength === 'number' && raw.maxMessageLength > 0
      ? raw.maxMessageLength
      : DEFAULT_MAX_MESSAGE_LENGTH;
  return {
    allowedTopics: stringArray(raw.allowedTopics),
    forbiddenTopics: stringArray(raw.forbiddenTopics),
    mustIncludeDisclaimer: optionalString(raw.mustIncludeDisclaimer),
    maxMessageLength: Math.min(Math.floor(maxMessageLength), 4000),
    fallbackMessage: optionalString(raw.fallbackMessage) ?? DEFAULT_FALLBACK_MESSAGE,
  };
}

export function normalizeEscalationRules(value: Prisma.JsonValue | unknown): EscalationRules {
  const raw = asObject(value);
  return {
    keywords: (stringArray(raw.keywords) ?? []).map((k) => k.toLowerCase()),
    onToolFailure: raw.onToolFailure === true,
    afterTurns:
      typeof raw.afterTurns === 'number' && raw.afterTurns > 0
        ? Math.floor(raw.afterTurns)
        : undefined,
    onLowConfidence: raw.onLowConfidence === true,
    teamId: optionalString(raw.teamId),
  };
}

export function normalizeAgentSettings(value: Prisma.JsonValue | unknown): AgentSettings {
  const raw = asObject(value);
  return {
    autoHandleNewConversations: raw.autoHandleNewConversations === true,
    channelIds: stringArray(raw.channelIds),
    greeting: optionalString(raw.greeting),
    monthlyBudgetMicros:
      typeof raw.monthlyBudgetMicros === 'number' && raw.monthlyBudgetMicros >= 0
        ? Math.floor(raw.monthlyBudgetMicros)
        : undefined,
    redactPii: raw.redactPii === true,
  };
}

export const ESCALATE_TOKEN = 'ESCALATE';
export const SEARCH_KNOWLEDGE_TOOL = 'search_knowledge';
export const ESCALATE_TOOL = 'escalate_to_human';
