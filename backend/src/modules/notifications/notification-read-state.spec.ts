import { presentForUser, unreadWhere } from './notification-read-state';

const base = {
  id: 'n1',
  organizationId: 'o1',
  type: 't',
  title: 'T',
  body: null,
  data: {},
  createdAt: new Date(0),
};

describe('notification read state', () => {
  it('uses the per user read row for organization wide notifications', () => {
    const readAt = new Date(1000);
    const shared = { ...base, userId: null, readAt: new Date(5), reads: [{ readAt }] };
    expect(presentForUser(shared).readAt).toEqual(readAt);
    expect(presentForUser({ ...shared, reads: [] }).readAt).toBeNull();
  });

  it('keeps Notification.readAt for personal notifications', () => {
    const readAt = new Date(2000);
    const personal = { ...base, userId: 'u1', readAt, reads: [] };
    expect(presentForUser(personal).readAt).toEqual(readAt);
    expect(presentForUser(personal)).not.toHaveProperty('reads');
  });

  it('builds an unread filter that scopes reads to the user', () => {
    expect(unreadWhere('o1', 'u1')).toEqual({
      organizationId: 'o1',
      OR: [
        { userId: 'u1', readAt: null },
        { userId: null, reads: { none: { userId: 'u1' } } },
      ],
    });
  });
});
