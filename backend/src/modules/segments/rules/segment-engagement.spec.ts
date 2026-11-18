import { compileSegmentRules } from './segment-rule.compiler';
import { engagementRules } from './segment-engagement';
import { validateSegmentRules } from './segment-rule.validator';

const organizationId = 'org-1';
const now = new Date('2026-06-15T00:00:00.000Z');
const campaignId = '6f1c2b1e-0d2a-4f0f-9d3c-7a9b2b5c1d2e';
const otherId = '7a1c2b1e-0d2a-4f0f-9d3c-7a9b2b5c1d2e';
const tenant = { campaign: { organizationId } };

describe('campaign engagement rules', () => {
  it('compiles positive operators to one some clause on recipients', () => {
    const where = compileSegmentRules(engagementRules('clicked', { campaignId }), {
      organizationId,
      now,
    });
    expect(where).toEqual({
      campaignRecipients: {
        some: { AND: [{ ...tenant, campaignId }, { clickedAt: { not: null } }] },
      },
    });
  });

  it('compiles negative operators to sent but never did X', () => {
    const where = compileSegmentRules(
      engagementRules('not_read', { campaignIds: [campaignId, otherId], withinDays: 30 }),
      { organizationId, now },
    );
    const scope = {
      ...tenant,
      campaignId: { in: [campaignId, otherId] },
      createdAt: { gte: new Date('2026-05-16T00:00:00.000Z') },
    };
    expect(where).toEqual({
      AND: [
        {
          campaignRecipients: {
            some: {
              AND: [scope, { status: { in: ['QUEUED', 'SENT', 'DELIVERED', 'READ', 'REPLIED'] } }],
            },
          },
        },
        {
          campaignRecipients: {
            none: {
              AND: [
                scope,
                { OR: [{ readAt: { not: null } }, { status: { in: ['READ', 'REPLIED'] } }] },
              ],
            },
          },
        },
      ],
    });
  });

  it('compiles every operator', () => {
    const operators = [
      'sent',
      'delivered',
      'read',
      'not_read',
      'clicked',
      'not_clicked',
      'replied',
      'not_replied',
      'converted',
      'not_converted',
    ] as const;
    for (const operator of operators) {
      const where = compileSegmentRules(engagementRules(operator, { withinDays: 7 }), {
        organizationId,
        now,
      });
      expect(JSON.stringify(where)).toContain('campaignRecipients');
    }
  });

  it('compiles last clicked conditions', () => {
    const rules = (operator: string, value?: number) => ({
      combinator: 'and' as const,
      conditions: [{ field: 'lastClickedAt' as const, operator: operator as never, value }],
    });
    const cutoff = new Date('2026-06-08T00:00:00.000Z');
    expect(compileSegmentRules(rules('within_days', 7), { organizationId, now })).toEqual({
      campaignRecipients: { some: { AND: [tenant, { clickedAt: { gte: cutoff } }] } },
    });
    expect(compileSegmentRules(rules('is_not_set'), { organizationId, now })).toEqual({
      campaignRecipients: { none: { AND: [tenant, { clickedAt: { not: null } }] } },
    });
    expect(compileSegmentRules(rules('older_than_days', 7), { organizationId, now })).toEqual({
      AND: [
        { campaignRecipients: { some: { AND: [tenant, { clickedAt: { not: null } }] } } },
        { campaignRecipients: { none: { AND: [tenant, { clickedAt: { gte: cutoff } }] } } },
      ],
    });
  });

  it('validates engagement values', () => {
    const check = (operator: string, value: unknown) =>
      validateSegmentRules({
        combinator: 'and',
        conditions: [{ field: 'campaign_engagement', operator, value }],
      });
    expect(check('clicked', { campaignId }).ok).toBe(true);
    expect(check('not_replied', { campaignIds: [campaignId], withinDays: 14 }).ok).toBe(true);
    expect(check('read', { withinDays: 30 }).ok).toBe(true);
    expect(check('read', {}).ok).toBe(false);
    expect(check('read', { campaignId: 'nope' }).ok).toBe(false);
    expect(check('read', { campaignId, campaignIds: [otherId] }).ok).toBe(false);
    expect(check('read', { campaignIds: [] }).ok).toBe(false);
    expect(check('read', { withinDays: 0 }).ok).toBe(false);
    expect(check('read', { campaignId, extra: 1 }).ok).toBe(false);
    expect(check('read', campaignId).ok).toBe(false);
    expect(check('eq', { campaignId }).ok).toBe(false);
    expect(
      validateSegmentRules({
        combinator: 'and',
        conditions: [{ field: 'lastClickedAt', operator: 'clicked', value: 3 }],
      }).ok,
    ).toBe(false);
    expect(
      validateSegmentRules({
        combinator: 'and',
        conditions: [{ field: 'lastClickedAt', operator: 'within_days', value: 3 }],
      }).ok,
    ).toBe(true);
  });
});
