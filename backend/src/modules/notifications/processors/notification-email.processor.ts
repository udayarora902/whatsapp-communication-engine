import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { EMAIL_SENDER, EmailSender } from '../email/email-sender.interface';
import {
  NOTIFICATION_JOBS,
  NotificationEmailJob,
  TransactionalEmailJob,
} from '../notifications.contracts';
import { isEmailDisabled, readPreferences } from '../preferences/notification-preferences';
import { isEmailTemplateKey, renderEmailTemplate } from '../templates';

const ADMIN_ROLE_KEYS = ['owner', 'admin'];

interface Recipient {
  userId: string;
  email: string;
}

@Processor(QUEUES.NOTIFICATIONS)
export class NotificationEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationEmailProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case NOTIFICATION_JOBS.NOTIFICATION_EMAIL:
        await this.sendNotificationEmail(job.data as NotificationEmailJob);
        return;
      case NOTIFICATION_JOBS.TRANSACTIONAL_EMAIL:
        await this.sendTransactional(job.data as TransactionalEmailJob);
        return;
      default:
        throw new UnrecoverableError(`Unknown notifications job ${job.name}`);
    }
  }

  private async sendTransactional(data: TransactionalEmailJob): Promise<void> {
    if (!isEmailTemplateKey(data.templateKey)) {
      throw new UnrecoverableError(`Unknown email template ${data.templateKey}`);
    }
    const rendered = renderEmailTemplate(data.templateKey, data.vars ?? {});
    await this.sender.send({ to: data.to, ...rendered, tags: { template: data.templateKey } });
  }

  // A missing notification is terminal (deleted tenant); a failing sender is retried by BullMQ.
  private async sendNotificationEmail(data: NotificationEmailJob): Promise<void> {
    const notification = await this.prisma.notification.findFirst({
      where: { id: data.notificationId, organizationId: data.organizationId },
      include: { organization: { select: { name: true, settings: true } } },
    });
    if (!notification) {
      throw new UnrecoverableError(`Notification ${data.notificationId} not found`);
    }
    const settings = notification.organization.settings;
    const recipients = (
      await this.resolveRecipients(data.organizationId, notification.userId)
    ).filter((r) => !isEmailDisabled(readPreferences(settings, r.userId), notification.type));
    if (recipients.length === 0) {
      this.logger.debug(`No email recipients for notification ${notification.id}`);
      return;
    }
    const rendered = renderEmailTemplate('notification', {
      title: notification.title,
      body: notification.body ?? '',
      organizationName: notification.organization.name,
    });
    for (const recipient of recipients) {
      await this.sender.send({
        to: recipient.email,
        ...rendered,
        tags: { type: notification.type, notificationId: notification.id },
      });
    }
  }

  private async resolveRecipients(
    organizationId: string,
    userId: string | null,
  ): Promise<Recipient[]> {
    if (userId) {
      const member = await this.prisma.organizationMember.findFirst({
        where: {
          organizationId,
          userId,
          status: 'ACTIVE',
          user: { isActive: true, deletedAt: null },
        },
        select: { userId: true, user: { select: { email: true } } },
      });
      return member ? [{ userId: member.userId, email: member.user.email }] : [];
    }
    const admins = await this.prisma.organizationMember.findMany({
      where: {
        organizationId,
        status: 'ACTIVE',
        role: { key: { in: ADMIN_ROLE_KEYS } },
        user: { isActive: true, deletedAt: null },
      },
      select: { userId: true, user: { select: { email: true } } },
      take: 50,
    });
    const byEmail = new Map(admins.map((m) => [m.user.email, m.userId]));
    return Array.from(byEmail, ([email, userId]) => ({ email, userId }));
  }
}
