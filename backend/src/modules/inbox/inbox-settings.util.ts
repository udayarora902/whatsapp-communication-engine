import { normalizeAssignmentRules } from './assignment-rules';
import { normalizeAutomationSettings } from './inbox-automation-settings';
import { INBOX_SETTINGS_KEY, InboxSettings, asRecord } from './inbox.types';

function positiveIntOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

// Settings are stored under organization.settings.inbox. Flat legacy keys (inboxDefaultTeamId,
// inboxAssignmentRules) are still honoured so older tenants keep their routing until they save.
// The business hours timezone stays null here when it follows the organization timezone.
export function readInboxSettings(organizationSettings: unknown): InboxSettings {
  const root = asRecord(organizationSettings);
  const inbox = asRecord(root[INBOX_SETTINGS_KEY]);
  return {
    defaultTeamId: stringOrNull(inbox.defaultTeamId ?? root.inboxDefaultTeamId),
    assignmentRules: normalizeAssignmentRules(inbox.assignmentRules ?? root.inboxAssignmentRules),
    firstResponseSlaMinutes: positiveIntOrNull(
      inbox.firstResponseSlaMinutes ?? root.inboxFirstResponseSlaMinutes,
    ),
    resolutionSlaMinutes: positiveIntOrNull(
      inbox.resolutionSlaMinutes ?? root.inboxResolutionSlaMinutes,
    ),
    ...normalizeAutomationSettings(inbox),
  };
}

export function mergeInboxSettings(
  organizationSettings: unknown,
  next: InboxSettings,
): Record<string, unknown> {
  const root = { ...asRecord(organizationSettings) };
  // Legacy flat keys are dropped once the nested block exists so there is one source of truth.
  delete root.inboxDefaultTeamId;
  delete root.inboxAssignmentRules;
  delete root.inboxFirstResponseSlaMinutes;
  delete root.inboxResolutionSlaMinutes;
  root[INBOX_SETTINGS_KEY] = {
    defaultTeamId: next.defaultTeamId,
    assignmentRules: next.assignmentRules,
    firstResponseSlaMinutes: next.firstResponseSlaMinutes,
    resolutionSlaMinutes: next.resolutionSlaMinutes,
    businessHours: next.businessHours,
    awayMessage: next.awayMessage,
    greetingMessage: next.greetingMessage,
    autoReplySkipIfHumanActiveMinutes: next.autoReplySkipIfHumanActiveMinutes,
    csat: next.csat,
  };
  return root;
}
