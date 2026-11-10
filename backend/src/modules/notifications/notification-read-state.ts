import { Notification, NotificationRead, Prisma } from '@prisma/client';

export type NotificationWithReads = Notification & { reads: Pick<NotificationRead, 'readAt'>[] };

// Members see their own notifications and the organization wide ones (userId null).
export function visibleWhere(
  organizationId: string,
  userId: string,
): Prisma.NotificationWhereInput {
  return { organizationId, OR: [{ userId }, { userId: null }] };
}

// Personal notifications keep Notification.readAt. Organization wide rows are shared, so read state
// for them lives in NotificationRead keyed by the reading user.
export function unreadWhere(organizationId: string, userId: string): Prisma.NotificationWhereInput {
  return {
    organizationId,
    OR: [
      { userId, readAt: null },
      { userId: null, reads: { none: { userId } } },
    ],
  };
}

export function readsInclude(userId: string) {
  return {
    reads: { where: { userId }, select: { readAt: true }, take: 1 },
  } satisfies Prisma.NotificationInclude;
}

// Collapses the per user read row into readAt so clients see one consistent shape.
export function presentForUser(row: NotificationWithReads): Notification {
  const { reads, ...notification } = row;
  if (notification.userId) {
    return notification;
  }
  return { ...notification, readAt: reads[0]?.readAt ?? null };
}
