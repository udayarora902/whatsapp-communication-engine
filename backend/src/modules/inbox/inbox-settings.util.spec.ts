import { effectiveBusinessHours } from './inbox-automation-settings';
import { mergeInboxSettings, readInboxSettings } from './inbox-settings.util';

describe('inbox settings', () => {
  it('reads nested settings and ignores invalid values', () => {
    const settings = readInboxSettings({
      inbox: {
        defaultTeamId: 'team-1',
        assignmentRules: [{ teamId: 'team-2', keyword: ' vip ' }],
        firstResponseSlaMinutes: 15.4,
        resolutionSlaMinutes: -1,
      },
    });
    expect(settings).toMatchObject({
      defaultTeamId: 'team-1',
      assignmentRules: [{ teamId: 'team-2', keyword: 'vip' }],
      firstResponseSlaMinutes: 15,
      resolutionSlaMinutes: null,
    });
  });

  it('applies automation defaults and clamps out of range values', () => {
    const empty = readInboxSettings({});
    expect(empty.businessHours).toBeNull();
    expect(empty.awayMessage).toEqual({
      enabled: false,
      text: '',
      cooldownMinutes: 240,
      skipWhenAgentOnline: true,
    });
    expect(empty.autoReplySkipIfHumanActiveMinutes).toBe(30);
    expect(empty.csat).toMatchObject({
      enabled: false,
      sendOnResolve: true,
      delayMinutes: 0,
      scale: 'stars_5',
      commentPrompt: null,
      expiresAfterHours: 24,
      excludeTeamIds: [],
    });
    const custom = readInboxSettings({
      inbox: {
        csat: { delayMinutes: 5000, scale: 'thumbs', commentPrompt: '  ' },
        businessHours: {
          weekly: {
            mon: [
              { open: '09:00', close: '18:00' },
              { open: 'bad', close: '10:00' },
            ],
          },
          holidays: [{ date: '2026-12-25', name: 'Christmas' }, { date: 'soon' }],
        },
      },
    });
    expect(custom.csat).toMatchObject({ delayMinutes: 1440, scale: 'thumbs', commentPrompt: null });
    expect(custom.businessHours).toEqual({
      timezone: null,
      weekly: { mon: [{ open: '09:00', close: '18:00' }] },
      holidays: [{ date: '2026-12-25', name: 'Christmas' }],
    });
    expect(effectiveBusinessHours(custom.businessHours, 'Asia/Kolkata')?.timezone).toBe(
      'Asia/Kolkata',
    );
  });

  it('honours legacy flat keys and empty settings', () => {
    expect(readInboxSettings({ inboxDefaultTeamId: 't', inboxAssignmentRules: [] })).toMatchObject({
      defaultTeamId: 't',
      assignmentRules: [],
    });
    expect(readInboxSettings(null).defaultTeamId).toBeNull();
  });

  it('merges without touching unrelated keys and drops legacy ones', () => {
    const base = readInboxSettings({});
    const merged = mergeInboxSettings(
      { billing: { plan: 'pro' }, inboxDefaultTeamId: 'old' },
      { ...base, defaultTeamId: 'new', firstResponseSlaMinutes: 5 },
    );
    expect(merged.billing).toEqual({ plan: 'pro' });
    expect(merged.inboxDefaultTeamId).toBeUndefined();
    expect(merged.inbox).toMatchObject({
      defaultTeamId: 'new',
      assignmentRules: [],
      firstResponseSlaMinutes: 5,
      resolutionSlaMinutes: null,
      awayMessage: base.awayMessage,
      csat: base.csat,
    });
    expect(readInboxSettings(merged)).toEqual({
      ...base,
      defaultTeamId: 'new',
      firstResponseSlaMinutes: 5,
    });
  });
});
