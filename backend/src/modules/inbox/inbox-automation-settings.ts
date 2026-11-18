import { BusinessHours, BusinessInterval, WEEKDAYS, Weekday, parseClock } from './business-hours';
import { asRecord } from './inbox.types';

export interface StoredBusinessHours extends Omit<BusinessHours, 'timezone'> {
  // Null means the organization timezone, resolved when settings are read.
  timezone: string | null;
}

export interface AwayMessageSettings {
  enabled: boolean;
  text: string;
  cooldownMinutes: number;
  skipWhenAgentOnline: boolean;
}

export interface GreetingMessageSettings {
  enabled: boolean;
  text: string;
}

export type CsatScale = 'stars_5' | 'thumbs';

export interface CsatSettings {
  enabled: boolean;
  sendOnResolve: boolean;
  delayMinutes: number;
  question: string;
  scale: CsatScale;
  commentPrompt: string | null;
  expiresAfterHours: number;
  excludeTeamIds: string[];
}

export interface InboxAutomationSettings {
  businessHours: StoredBusinessHours | null;
  awayMessage: AwayMessageSettings;
  greetingMessage: GreetingMessageSettings;
  autoReplySkipIfHumanActiveMinutes: number;
  csat: CsatSettings;
}

export const DEFAULT_AWAY_COOLDOWN_MINUTES = 240;
export const DEFAULT_HUMAN_ACTIVE_MINUTES = 30;
export const DEFAULT_CSAT_QUESTION = 'How would you rate the help you received today?';

function str(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function int(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function intervals(value: unknown): BusinessInterval[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => asRecord(item))
    .filter((item) => typeof item.open === 'string' && typeof item.close === 'string')
    .map((item) => ({ open: item.open as string, close: item.close as string }))
    .filter((item) => parseClock(item.open) !== null && parseClock(item.close) !== null);
}

export function normalizeBusinessHours(value: unknown): StoredBusinessHours | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = asRecord(value);
  const weeklyRaw = asRecord(record.weekly);
  const weekly: Partial<Record<Weekday, BusinessInterval[]>> = {};
  for (const day of WEEKDAYS) {
    const list = intervals(weeklyRaw[day]);
    if (list.length > 0) {
      weekly[day] = list;
    }
  }
  const holidays = (Array.isArray(record.holidays) ? record.holidays : [])
    .map((item) => asRecord(item))
    .filter((item) => typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date))
    .map((item) => ({ date: item.date as string, name: str(item.name, '') }));
  const timezone = typeof record.timezone === 'string' && record.timezone ? record.timezone : null;
  return { timezone, weekly, holidays };
}

export function normalizeAutomationSettings(
  inbox: Record<string, unknown>,
): InboxAutomationSettings {
  const away = asRecord(inbox.awayMessage);
  const greeting = asRecord(inbox.greetingMessage);
  const csat = asRecord(inbox.csat);
  const commentPrompt = typeof csat.commentPrompt === 'string' ? csat.commentPrompt : '';
  return {
    businessHours: normalizeBusinessHours(inbox.businessHours),
    awayMessage: {
      enabled: bool(away.enabled, false),
      text: str(away.text, ''),
      cooldownMinutes: int(away.cooldownMinutes, DEFAULT_AWAY_COOLDOWN_MINUTES, 1, 10080),
      skipWhenAgentOnline: bool(away.skipWhenAgentOnline, true),
    },
    greetingMessage: { enabled: bool(greeting.enabled, false), text: str(greeting.text, '') },
    autoReplySkipIfHumanActiveMinutes: int(
      inbox.autoReplySkipIfHumanActiveMinutes,
      DEFAULT_HUMAN_ACTIVE_MINUTES,
      0,
      1440,
    ),
    csat: {
      enabled: bool(csat.enabled, false),
      sendOnResolve: bool(csat.sendOnResolve, true),
      delayMinutes: int(csat.delayMinutes, 0, 0, 1440),
      question: str(csat.question, DEFAULT_CSAT_QUESTION) || DEFAULT_CSAT_QUESTION,
      scale: csat.scale === 'thumbs' ? 'thumbs' : 'stars_5',
      commentPrompt: commentPrompt.trim() ? commentPrompt : null,
      expiresAfterHours: int(csat.expiresAfterHours, 24, 1, 168),
      excludeTeamIds: strings(csat.excludeTeamIds),
    },
  };
}

// Fills the organization timezone into a stored schedule so callers always get a usable one.
export function effectiveBusinessHours(
  stored: StoredBusinessHours | null,
  organizationTimezone: string,
): BusinessHours | null {
  if (!stored) {
    return null;
  }
  return { ...stored, timezone: stored.timezone ?? organizationTimezone };
}
