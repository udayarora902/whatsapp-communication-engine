import { HttpStatus } from '@nestjs/common';
import { AssignmentStrategy, Prisma } from '@prisma/client';
import { DomainError } from '../../common/errors/domain.errors';
import { InboxAutomationSettings } from './inbox-automation-settings';

export interface InboxAssignmentRule {
  channelId?: string;
  keyword?: string;
  teamId: string;
  strategy?: AssignmentStrategy;
}

export interface InboxSettings extends InboxAutomationSettings {
  defaultTeamId: string | null;
  assignmentRules: InboxAssignmentRule[];
  firstResponseSlaMinutes: number | null;
  resolutionSlaMinutes: number | null;
}

export const INBOX_SETTINGS_KEY = 'inbox';

export const PRIORITY_RANK = { LOW: 0, NORMAL: 1, HIGH: 2, URGENT: 3 } as const;

export class ConversationChangedError extends DomainError {
  constructor(conversationId: string) {
    super(
      'CONVERSATION_CHANGED',
      'The conversation was modified by someone else, reload and retry',
      HttpStatus.CONFLICT,
      { conversationId },
    );
  }
}

export class ServiceWindowClosedError extends DomainError {
  constructor(lastInboundAt: Date | null) {
    super(
      'SERVICE_WINDOW_CLOSED',
      'The 24 hour customer service window is closed, only template messages can be sent',
      HttpStatus.UNPROCESSABLE_ENTITY,
      { lastInboundAt: lastInboundAt?.toISOString() ?? null },
    );
  }
}

export function asRecord(value: Prisma.JsonValue | unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function toJson(value: Record<string, unknown>): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}
