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
    expect(settings).toEqual({
      defaultTeamId: 'team-1',
      assignmentRules: [{ teamId: 'team-2', keyword: 'vip' }],
      firstResponseSlaMinutes: 15,
      resolutionSlaMinutes: null,
    });
  });

  it('honours legacy flat keys and empty settings', () => {
    expect(readInboxSettings({ inboxDefaultTeamId: 't', inboxAssignmentRules: [] })).toMatchObject({
      defaultTeamId: 't',
      assignmentRules: [],
    });
    expect(readInboxSettings(null).defaultTeamId).toBeNull();
  });

  it('merges without touching unrelated keys and drops legacy ones', () => {
    const merged = mergeInboxSettings(
      { billing: { plan: 'pro' }, inboxDefaultTeamId: 'old' },
      {
        defaultTeamId: 'new',
        assignmentRules: [],
        firstResponseSlaMinutes: 5,
        resolutionSlaMinutes: null,
      },
    );
    expect(merged.billing).toEqual({ plan: 'pro' });
    expect(merged.inboxDefaultTeamId).toBeUndefined();
    expect(merged.inbox).toEqual({
      defaultTeamId: 'new',
      assignmentRules: [],
      firstResponseSlaMinutes: 5,
      resolutionSlaMinutes: null,
    });
  });
});
