import { Job } from 'bullmq';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { LogEmailSender } from '../src/modules/notifications/email/log-email.sender';
import { NOTIFICATION_JOBS } from '../src/modules/notifications/notifications.contracts';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { NotificationEmailProcessor } from '../src/modules/notifications/processors/notification-email.processor';
import { TestApp, TestTenant } from './utils/test-app';

async function addMember(t: TestApp, owner: TestTenant, email: string, role: string) {
  const invite = await t
    .http()
    .post('/api/v1/members/invitations')
    .set(owner.headers)
    .send({ email, role })
    .expect(201);
  const reg = await t
    .http()
    .post('/api/v1/auth/register')
    .send({ email, password: 'super-secret-password-1', fullName: 'Member' })
    .expect(201);
  const authorization = `Bearer ${reg.body.tokens.accessToken}`;
  await t
    .http()
    .post('/api/v1/organizations/invitations/accept')
    .set('authorization', authorization)
    .send({ token: invite.body.token })
    .expect(200);
  return {
    userId: reg.body.user.id as string,
    headers: { authorization, 'x-organization-id': owner.organizationId },
  };
}

describe('Notifications (e2e)', () => {
  const t = new TestApp();
  let notifications: NotificationsService;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    notifications = t.app.get(NotificationsService);
  });

  afterAll(async () => {
    await t.close();
  });

  it('persists a personal notification, lists it and tracks read state', async () => {
    const owner = await t.createTenant();
    const created = await notifications.notify({
      organizationId: owner.organizationId,
      userId: owner.userId,
      type: 'inbox.assigned',
      title: 'Conversation assigned',
      body: 'A conversation was assigned to you',
    });
    const list = await t.http().get('/api/v1/notifications').set(owner.headers).expect(200);
    expect(list.body.items[0]).toMatchObject({
      id: created.id,
      title: 'Conversation assigned',
      readAt: null,
    });
    const count = await t
      .http()
      .get('/api/v1/notifications/unread-count')
      .set(owner.headers)
      .expect(200);
    expect(count.body.unread).toBe(1);

    const read = await t
      .http()
      .post(`/api/v1/notifications/${created.id}/read`)
      .set(owner.headers)
      .expect(200);
    expect(read.body.readAt).not.toBeNull();
    const unread = await t
      .http()
      .get('/api/v1/notifications?unread=true')
      .set(owner.headers)
      .expect(200);
    expect(unread.body.total).toBe(0);
  });

  it('marks all read and hides other users personal notifications', async () => {
    const owner = await t.createTenant();
    const member = await addMember(t, owner, `n-${Date.now()}@example.com`, 'support_agent');
    await notifications.notify({
      organizationId: owner.organizationId,
      userId: owner.userId,
      type: 'x.a',
      title: 'A',
    });
    await notifications.notify({
      organizationId: owner.organizationId,
      userId: owner.userId,
      type: 'x.b',
      title: 'B',
    });
    const mine = await notifications.notify({
      organizationId: owner.organizationId,
      userId: member.userId,
      type: 'x.c',
      title: 'C',
    });

    const ownerList = await t.http().get('/api/v1/notifications').set(owner.headers).expect(200);
    expect(ownerList.body.total).toBe(2);
    await t.http().post(`/api/v1/notifications/${mine.id}/read`).set(owner.headers).expect(404);
    const all = await t
      .http()
      .post('/api/v1/notifications/read-all')
      .set(owner.headers)
      .expect(200);
    expect(all.body.updated).toBe(2);
    const count = await t
      .http()
      .get('/api/v1/notifications/unread-count')
      .set(member.headers)
      .expect(200);
    expect(count.body.unread).toBe(1);
  });

  it('shows organization wide notifications to every member', async () => {
    const owner = await t.createTenant();
    const member = await addMember(t, owner, `w-${Date.now()}@example.com`, 'read_only');
    await notifications.notify({
      organizationId: owner.organizationId,
      type: 'org.announcement',
      title: 'Maintenance tonight',
    });
    for (const headers of [owner.headers, member.headers]) {
      const list = await t.http().get('/api/v1/notifications').set(headers).expect(200);
      expect(list.body.items.map((n: { title: string }) => n.title)).toContain(
        'Maintenance tonight',
      );
    }
    const other = await t.createTenant();
    const otherList = await t.http().get('/api/v1/notifications').set(other.headers).expect(200);
    expect(otherList.body.total).toBe(0);
  });

  it('accepts transactional emails for known templates only', async () => {
    await notifications.sendTransactionalEmail('someone@example.com', 'password_reset', {
      resetUrl: 'https://x',
    });
    await expect(notifications.sendTransactionalEmail('a@b.com', 'nope', {})).rejects.toMatchObject(
      { code: 'VALIDATION_FAILED' },
    );
  });

  it('tracks read state of organization wide notifications per member', async () => {
    const owner = await t.createTenant();
    const member = await addMember(t, owner, `r-${Date.now()}@example.com`, 'support_agent');
    const shared = await notifications.notify({
      organizationId: owner.organizationId,
      type: 'org.announcement',
      title: 'Shared',
    });
    const unread = (headers: Record<string, string>) =>
      t.http().get('/api/v1/notifications/unread-count').set(headers).expect(200);
    const read = await t
      .http()
      .post(`/api/v1/notifications/${shared.id}/read`)
      .set(owner.headers)
      .expect(200);
    expect(read.body.readAt).not.toBeNull();
    expect((await unread(owner.headers)).body.unread).toBe(0);
    expect((await unread(member.headers)).body.unread).toBe(1);
    const memberList = await t
      .http()
      .get('/api/v1/notifications?unread=true')
      .set(member.headers)
      .expect(200);
    expect(memberList.body.items).toEqual([
      expect.objectContaining({ id: shared.id, readAt: null }),
    ]);
    const ownerList = await t.http().get('/api/v1/notifications').set(owner.headers).expect(200);
    expect(ownerList.body.items[0].readAt).not.toBeNull();
    expect(ownerList.body.items[0].reads).toBeUndefined();
    // The shared row itself is untouched; read state lives in notification_reads.
    expect(
      (await t.prisma.notification.findUniqueOrThrow({ where: { id: shared.id } })).readAt,
    ).toBeNull();

    const all = await t
      .http()
      .post('/api/v1/notifications/read-all')
      .set(member.headers)
      .expect(200);
    expect(all.body.updated).toBe(1);
    expect((await unread(member.headers)).body.unread).toBe(0);
    const again = await t
      .http()
      .post('/api/v1/notifications/read-all')
      .set(member.headers)
      .expect(200);
    expect(again.body.updated).toBe(0);
  });

  it('stores email preferences per user and honours them when sending', async () => {
    const owner = await t.createTenant();
    const empty = await t
      .http()
      .get('/api/v1/notifications/preferences')
      .set(owner.headers)
      .expect(200);
    expect(empty.body).toEqual({ emailDisabledTypes: [] });
    await t
      .http()
      .put('/api/v1/notifications/preferences')
      .set(owner.headers)
      .send({ emailDisabledTypes: ['security.login'] })
      .expect(422);
    await t
      .http()
      .put('/api/v1/notifications/preferences')
      .set(owner.headers)
      .send({ emailDisabledTypes: ['billing.', 'integration.error', 'billing.'] })
      .expect(200);
    const saved = await t
      .http()
      .get('/api/v1/notifications/preferences')
      .set(owner.headers)
      .expect(200);
    expect(saved.body).toEqual({ emailDisabledTypes: ['billing.', 'integration.error'] });

    const sender = new LogEmailSender();
    const processor = new NotificationEmailProcessor(t.app.get(PrismaService), sender);
    const send = async (type: string) => {
      const n = await notifications.notify({
        organizationId: owner.organizationId,
        type,
        title: type,
        data: { email: false },
      });
      await processor.process({
        name: NOTIFICATION_JOBS.NOTIFICATION_EMAIL,
        data: { organizationId: owner.organizationId, notificationId: n.id },
      } as Job);
    };
    await send('billing.payment_failed');
    await send('integration.error');
    expect(sender.all()).toHaveLength(0);
    await send('security.new_login');
    await send('integration.uninstalled');
    expect(sender.all().map((m) => m.tags?.type)).toEqual([
      'security.new_login',
      'integration.uninstalled',
    ]);
  });
});
