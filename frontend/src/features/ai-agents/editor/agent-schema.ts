import { z } from 'zod';
import { PROVIDERS, type Agent } from '../types';

// Mirrors backend/src/modules/ai-agents/dto/ai-agents.dto.ts. Numbers are edited as text so an
// emptied optional field stays empty instead of becoming NaN or zero.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const numberText = (min: number, max: number, opts: { int?: boolean; required?: boolean } = {}) =>
  z.string().trim().superRefine((v, ctx) => {
    if (v === '') {
      if (opts.required) ctx.addIssue({ code: 'custom', message: 'Required' });
      return;
    }
    const n = Number(v);
    if (!Number.isFinite(n) || (opts.int && !Number.isInteger(n)) || n < min || n > max) {
      ctx.addIssue({ code: 'custom', message: `Enter ${opts.int ? 'a whole number' : 'a number'} from ${min} to ${max}` });
    }
  });

const lines = (maxItems: number, maxLength: number) =>
  z.string().superRefine((v, ctx) => {
    const items = splitLines(v);
    if (items.length > maxItems) ctx.addIssue({ code: 'custom', message: `At most ${maxItems} entries` });
    if (items.some((i) => i.length > maxLength)) ctx.addIssue({ code: 'custom', message: `Each entry is at most ${maxLength} characters` });
  });

export const agentSchema = z.object({
  name: z.string().trim().min(1, 'Name the agent').max(120, 'At most 120 characters'),
  description: z.string().max(500, 'At most 500 characters'),
  provider: z.enum(PROVIDERS),
  model: z.string().trim().max(120, 'At most 120 characters'),
  instructions: z.string().trim().min(1, 'Tell the agent what it does and how to behave').max(20_000, 'At most 20000 characters'),
  personality: z.string().max(2000, 'At most 2000 characters'),
  language: z.string().trim().min(1, 'Required').max(16, 'Use a language code such as en or hi'),
  temperature: numberText(0, 1, { required: true }),
  maxOutputTokens: numberText(64, 8192, { int: true, required: true }),
  maxTurnsPerConversation: numberText(1, 500, { int: true, required: true }),
  allowedTopics: lines(50, 120),
  forbiddenTopics: lines(50, 120),
  mustIncludeDisclaimer: z.string().max(500, 'At most 500 characters'),
  maxMessageLength: numberText(50, 4000, { int: true }),
  fallbackMessage: z.string().max(1000, 'At most 1000 characters'),
  keywords: lines(100, 80),
  onToolFailure: z.boolean(),
  afterTurns: numberText(1, 500, { int: true }),
  onLowConfidence: z.boolean(),
  teamId: z.string().trim().refine((v) => v === '' || UUID.test(v), 'Paste a team id from Settings, Teams'),
  knowledgeSourceIds: z.array(z.string()).max(50, 'At most 50 sources'),
  autoHandleNewConversations: z.boolean(),
  channelIds: z.array(z.string()).max(50),
  greeting: z.string().max(1000, 'At most 1000 characters'),
  monthlyBudgetUsd: numberText(0, 1_000_000),
  redactPii: z.boolean(),
});
export type AgentValues = z.infer<typeof agentSchema>;

export function splitLines(v: string): string[] {
  return v.split('\n').map((s) => s.trim()).filter(Boolean);
}

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));

export function toValues(agent?: Agent): AgentValues {
  const r = agent?.responseRules ?? {};
  const e = agent?.escalationRules ?? {};
  const s = agent?.settings ?? {};
  return {
    name: agent?.name ?? '',
    description: agent?.description ?? '',
    provider: (PROVIDERS as readonly string[]).includes(agent?.provider ?? '') ? (agent!.provider as AgentValues['provider']) : 'anthropic',
    model: agent?.model ?? '',
    instructions: agent?.instructions ?? '',
    personality: agent?.personality ?? '',
    language: agent?.language ?? 'en',
    temperature: str(agent?.temperature ?? 0.3),
    maxOutputTokens: str(agent?.maxOutputTokens ?? 1024),
    maxTurnsPerConversation: str(agent?.maxTurnsPerConversation ?? 20),
    allowedTopics: (r.allowedTopics ?? []).join('\n'),
    forbiddenTopics: (r.forbiddenTopics ?? []).join('\n'),
    mustIncludeDisclaimer: r.mustIncludeDisclaimer ?? '',
    maxMessageLength: str(r.maxMessageLength),
    fallbackMessage: r.fallbackMessage ?? '',
    keywords: (e.keywords ?? []).join('\n'),
    onToolFailure: e.onToolFailure ?? false,
    afterTurns: str(e.afterTurns),
    onLowConfidence: e.onLowConfidence ?? false,
    teamId: e.teamId ?? '',
    knowledgeSourceIds: agent?.knowledgeSourceIds ?? [],
    autoHandleNewConversations: s.autoHandleNewConversations ?? false,
    channelIds: s.channelIds ?? [],
    greeting: s.greeting ?? '',
    monthlyBudgetUsd: s.monthlyBudgetMicros === undefined ? '' : String(s.monthlyBudgetMicros / 1_000_000),
    redactPii: s.redactPii ?? false,
  };
}

const optional = <T>(v: T | '' | undefined) => (v === '' || v === undefined ? undefined : v);
const optNumber = (v: string) => (v.trim() === '' ? undefined : Number(v));

export function toPayload(v: AgentValues): Record<string, unknown> {
  return {
    name: v.name.trim(),
    description: v.description.trim(),
    provider: v.provider,
    // An empty model lets the backend pick the provider's default.
    ...(v.model.trim() ? { model: v.model.trim() } : {}),
    instructions: v.instructions,
    personality: v.personality,
    language: v.language.trim(),
    temperature: Number(v.temperature),
    maxOutputTokens: Number(v.maxOutputTokens),
    maxTurnsPerConversation: Number(v.maxTurnsPerConversation),
    responseRules: {
      allowedTopics: splitLines(v.allowedTopics),
      forbiddenTopics: splitLines(v.forbiddenTopics),
      mustIncludeDisclaimer: optional(v.mustIncludeDisclaimer.trim()),
      maxMessageLength: optNumber(v.maxMessageLength),
      fallbackMessage: optional(v.fallbackMessage.trim()),
    },
    escalationRules: {
      keywords: splitLines(v.keywords),
      onToolFailure: v.onToolFailure,
      afterTurns: optNumber(v.afterTurns),
      onLowConfidence: v.onLowConfidence,
      teamId: optional(v.teamId.trim()),
    },
    knowledgeSourceIds: v.knowledgeSourceIds,
    settings: {
      autoHandleNewConversations: v.autoHandleNewConversations,
      channelIds: v.channelIds,
      greeting: optional(v.greeting.trim()),
      monthlyBudgetMicros: v.monthlyBudgetUsd.trim() === '' ? undefined : Math.round(Number(v.monthlyBudgetUsd) * 1_000_000),
      redactPii: v.redactPii,
    },
  };
}
