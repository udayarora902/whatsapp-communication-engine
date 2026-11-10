import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Notification, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { Paginated, paginate } from '../../common/dto/pagination.dto';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { defaultJobOptions, tenantJobId } from '../../infra/queue/job-options';
import { QUEUES } from '../../infra/queue/queue-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ListNotificationsQueryDto } from './dto/notifications.dto';
import { shouldEmail } from './email/email-policy';
import {
  EmailTemplateKey,
  NOTIFICATION_CREATED_EVENT,
  NOTIFICATION_JOBS,
  NotificationCreatedPayload,
  NotificationEmailJob,
  NotifyInput,
  TransactionalEmailJob,
} from './notifications.contracts';
import { isEmailTemplateKey } from './templates';
import { presentForUser, readsInclude, unreadWhere, visibleWhere } from './notification-read-state';

const MARK_ALL_BATCH = 500;

export type { NotifyInput } from './notifications.contracts';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
    @InjectQueue(QUEUES.NOTIFICATIONS) private readonly queue: Queue,
  ) {}

  // Persist first so the in-app inbox is always complete, then fan out to sockets and email.
  async notify(input: NotifyInput): Promise<Notification> {
    const notification = await this.prisma.notification.create({
      data: {
        organizationId: input.organizationId,
        userId: input.userId ?? null,
        type: input.type,
        title: input.title,
        body: input.body,
        data: (input.data ?? {}) as Prisma.InputJsonValue,
      },
    });
    const payload: NotificationCreatedPayload = {
      notificationId: notification.id,
      userId: notification.userId,
      type: notification.type,
      title: notification.title,
    };
    this.events.publish(NOTIFICATION_CREATED_EVENT, input.organizationId, payload);
    if (shouldEmail(input.type, input.data)) {
      await this.enqueueNotificationEmail(notification);
    }
    return notification;
  }

  // Used by auth and members for invitations, verification and password resets.
  async sendTransactionalEmail(
    to: string,
    templateKey: EmailTemplateKey | string,
    vars: Record<string, unknown>,
    options: { organizationId?: string; jobId?: string } = {},
  ): Promise<void> {
    if (!isEmailTemplateKey(templateKey)) {
      throw new ValidationDomainError(`Unknown email template: ${templateKey}`);
    }
    const job: TransactionalEmailJob = {
      to,
      templateKey,
      vars,
      organizationId: options.organizationId,
    };
    await this.queue.add(NOTIFICATION_JOBS.TRANSACTIONAL_EMAIL, job, {
      ...defaultJobOptions,
      ...(options.jobId ? { jobId: options.jobId } : {}),
    });
  }

  async listForUser(
    organizationId: string,
    userId: string,
    query: ListNotificationsQueryDto,
  ): Promise<Paginated<Notification>> {
    const where: Prisma.NotificationWhereInput = query.unread
      ? unreadWhere(organizationId, userId)
      : visibleWhere(organizationId, userId);
    if (query.type) {
      where.type = { startsWith: query.type };
    }
    const [rows, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        include: readsInclude(userId),
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return paginate(rows.map(presentForUser), total, query);
  }

  async unreadCount(organizationId: string, userId: string): Promise<number> {
    return this.prisma.notification.count({ where: unreadWhere(organizationId, userId) });
  }

  // Organization wide notifications record a NotificationRead row for this user only, so other
  // members keep seeing them as unread. Personal notifications update readAt in place.
  async markRead(
    organizationId: string,
    userId: string,
    notificationId: string,
  ): Promise<Notification> {
    const existing = await this.prisma.notification.findFirst({
      where: { id: notificationId, ...visibleWhere(organizationId, userId) },
      include: readsInclude(userId),
    });
    if (!existing) {
      throw new NotFoundDomainError('Notification', notificationId);
    }
    const current = presentForUser(existing);
    if (current.readAt) {
      return current;
    }
    if (existing.userId === null) {
      const read = await this.prisma.notificationRead.upsert({
        where: { notificationId_userId: { notificationId, userId } },
        create: { notificationId, userId },
        update: {},
      });
      return { ...current, readAt: read.readAt };
    }
    return this.prisma.notification.update({
      where: { id: notificationId },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(organizationId: string, userId: string): Promise<number> {
    const personal = await this.prisma.notification.updateMany({
      where: { organizationId, userId, readAt: null },
      data: { readAt: new Date() },
    });
    let shared = 0;
    // Batches keep memory bounded for organizations with a long announcement history.
    for (;;) {
      const batch = await this.prisma.notification.findMany({
        where: { organizationId, userId: null, reads: { none: { userId } } },
        select: { id: true },
        take: MARK_ALL_BATCH,
      });
      if (batch.length === 0) {
        break;
      }
      const created = await this.prisma.notificationRead.createMany({
        data: batch.map((n) => ({ notificationId: n.id, userId })),
        skipDuplicates: true,
      });
      shared += created.count;
      if (batch.length < MARK_ALL_BATCH) {
        break;
      }
    }
    return personal.count + shared;
  }

  private async enqueueNotificationEmail(notification: Notification): Promise<void> {
    const job: NotificationEmailJob = {
      organizationId: notification.organizationId,
      notificationId: notification.id,
    };
    try {
      await this.queue.add(NOTIFICATION_JOBS.NOTIFICATION_EMAIL, job, {
        ...defaultJobOptions,
        jobId: tenantJobId(notification.organizationId, 'notification-email', notification.id),
      });
    } catch (error) {
      this.logger.error(
        `Could not enqueue email for notification ${notification.id}: ${(error as Error).message}`,
      );
    }
  }
}
