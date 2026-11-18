import { CampaignRecipientStatus, Prisma } from '@prisma/client';
import { validate as isUuid } from 'uuid';
import { EngagementOperator, EngagementValue, RuleCondition } from './segment-rule.types';

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_ENGAGEMENT_CAMPAIGNS = 50;
export const MAX_ENGAGEMENT_DAYS = 365;

// A recipient counts as "sent" once the campaign handed it to messaging. QUEUED is included because
// MOCK channels never report provider statuses, the same rule campaign attribution uses.
const SENT_STATUSES: CampaignRecipientStatus[] = ['QUEUED', 'SENT', 'DELIVERED', 'READ', 'REPLIED'];

type PositiveOperator = Exclude<EngagementOperator, `not_${string}`>;

const POSITIVE_FILTERS: Record<PositiveOperator, Prisma.CampaignRecipientWhereInput> = {
  sent: { status: { in: SENT_STATUSES } },
  delivered: {
    OR: [{ deliveredAt: { not: null } }, { status: { in: ['DELIVERED', 'READ', 'REPLIED'] } }],
  },
  read: { OR: [{ readAt: { not: null } }, { status: { in: ['READ', 'REPLIED'] } }] },
  clicked: { clickedAt: { not: null } },
  replied: { OR: [{ repliedAt: { not: null } }, { status: 'REPLIED' }] },
  converted: { convertedAt: { not: null } },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateEngagementValue(value: unknown, path: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${path}.value must be an object with campaignId, campaignIds or withinDays`);
    return;
  }
  const unknown = Object.keys(value).filter(
    (k) => !['campaignId', 'campaignIds', 'withinDays'].includes(k),
  );
  if (unknown.length > 0) {
    errors.push(`${path}.value has unknown keys: ${unknown.join(', ')}`);
  }
  const { campaignId, campaignIds, withinDays } = value;
  if (campaignId !== undefined && (typeof campaignId !== 'string' || !isUuid(campaignId))) {
    errors.push(`${path}.value.campaignId must be a UUID`);
  }
  if (campaignIds !== undefined) {
    const valid =
      Array.isArray(campaignIds) &&
      campaignIds.length > 0 &&
      campaignIds.length <= MAX_ENGAGEMENT_CAMPAIGNS &&
      campaignIds.every((id) => typeof id === 'string' && isUuid(id));
    if (!valid) {
      errors.push(
        `${path}.value.campaignIds must be 1 to ${MAX_ENGAGEMENT_CAMPAIGNS} campaign UUIDs`,
      );
    }
  }
  if (campaignId !== undefined && campaignIds !== undefined) {
    errors.push(`${path}.value accepts campaignId or campaignIds, not both`);
  }
  if (withinDays !== undefined) {
    const valid =
      typeof withinDays === 'number' &&
      Number.isInteger(withinDays) &&
      withinDays >= 1 &&
      withinDays <= MAX_ENGAGEMENT_DAYS;
    if (!valid) {
      errors.push(
        `${path}.value.withinDays must be a whole number from 1 to ${MAX_ENGAGEMENT_DAYS}`,
      );
    }
  }
  if (campaignId === undefined && campaignIds === undefined && withinDays === undefined) {
    errors.push(`${path}.value needs campaignId, campaignIds or withinDays`);
  }
}

// Restricts recipient rows to the campaigns of the condition. The campaign relation filter keeps the
// lookup inside the tenant even though the contact filter around it already is.
function recipientScope(
  value: EngagementValue,
  organizationId: string,
  now: Date,
): Prisma.CampaignRecipientWhereInput {
  const scope: Prisma.CampaignRecipientWhereInput = { campaign: { organizationId } };
  if (value.campaignId) {
    scope.campaignId = value.campaignId;
  } else if (value.campaignIds && value.campaignIds.length > 0) {
    scope.campaignId = { in: value.campaignIds };
  }
  if (value.withinDays) {
    scope.createdAt = { gte: new Date(now.getTime() - value.withinDays * DAY_MS) };
  }
  return scope;
}

// Positive operators need one matching recipient row. Negative operators mean "was sent the
// campaign but never did X", so they require a sent row and forbid any row that did X.
export function compileEngagement(
  condition: RuleCondition,
  organizationId: string,
  now: Date,
): Prisma.ContactWhereInput {
  const operator = condition.operator as EngagementOperator;
  const scope = recipientScope(condition.value as EngagementValue, organizationId, now);
  if (operator.startsWith('not_')) {
    const positive = operator.slice(4) as PositiveOperator;
    return {
      AND: [
        { campaignRecipients: { some: { AND: [scope, POSITIVE_FILTERS.sent] } } },
        { campaignRecipients: { none: { AND: [scope, POSITIVE_FILTERS[positive]] } } },
      ],
    };
  }
  return {
    campaignRecipients: { some: { AND: [scope, POSITIVE_FILTERS[operator as PositiveOperator]] } },
  };
}

// Clicks are tracked per campaign recipient, so the last click of a contact is the newest
// clickedAt across its recipient rows.
export function compileLastClicked(
  condition: RuleCondition,
  organizationId: string,
  now: Date,
): Prisma.ContactWhereInput {
  const tenant: Prisma.CampaignRecipientWhereInput = { campaign: { organizationId } };
  const clicked = { AND: [tenant, { clickedAt: { not: null } }] };
  const days = typeof condition.value === 'number' ? condition.value : 0;
  const recent = { AND: [tenant, { clickedAt: { gte: new Date(now.getTime() - days * DAY_MS) } }] };
  switch (condition.operator) {
    case 'within_days':
      return { campaignRecipients: { some: recent } };
    case 'older_than_days':
      return {
        AND: [{ campaignRecipients: { some: clicked } }, { campaignRecipients: { none: recent } }],
      };
    case 'is_set':
      return { campaignRecipients: { some: clicked } };
    case 'is_not_set':
      return { campaignRecipients: { none: clicked } };
    default:
      return {};
  }
}

// Builds the single condition rule tree used by campaign retargeting.
export function engagementRules(
  operator: EngagementOperator,
  value: EngagementValue,
): { combinator: 'and'; conditions: RuleCondition[] } {
  return {
    combinator: 'and',
    conditions: [{ field: 'campaign_engagement', operator, value }],
  };
}
