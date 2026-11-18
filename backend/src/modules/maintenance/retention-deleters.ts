import { DeliveryStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  BatchDeleteOptions,
  cutoff,
  deleteInBatches,
  EXPIRED_TRACKED_LINK_GRACE_DAYS,
  LINK_CLICKS_DAYS,
  PROCESSED_WEBHOOK_EVENTS_DAYS,
  REFRESH_SESSION_GRACE_DAYS,
} from './retention-policy';

type IdRow = { id: string };

// Global maintenance deletes are the documented exception to the organizationId filter rule:
// they purge expired rows across every tenant by age alone.
export class RetentionDeleters {
  constructor(
    private readonly prisma: PrismaService,
    private readonly options: BatchDeleteOptions,
  ) {}

  private run(
    find: (take: number) => Promise<IdRow[]>,
    remove: (ids: string[]) => Promise<unknown>,
  ): Promise<number> {
    return deleteInBatches(async (limit) => {
      const rows = await find(limit);
      if (rows.length > 0) {
        await remove(rows.map((row) => row.id));
      }
      return rows.length;
    }, this.options);
  }

  idempotencyKeys(now: Date): Promise<number> {
    const where: Prisma.IdempotencyKeyWhereInput = { expiresAt: { lt: now } };
    return this.run(
      (take) => this.prisma.idempotencyKey.findMany({ where, select: { id: true }, take }),
      (ids) => this.prisma.idempotencyKey.deleteMany({ where: { id: { in: ids } } }),
    );
  }

  processedWebhookEvents(now: Date): Promise<number> {
    const where = { receivedAt: { lt: cutoff(now, PROCESSED_WEBHOOK_EVENTS_DAYS) } };
    return this.run(
      (take) => this.prisma.processedWebhookEvent.findMany({ where, select: { id: true }, take }),
      (ids) => this.prisma.processedWebhookEvent.deleteMany({ where: { id: { in: ids } } }),
    );
  }

  webhookDeliveries(now: Date, days: number): Promise<number> {
    const where: Prisma.WebhookDeliveryWhereInput = {
      status: { in: [DeliveryStatus.DELIVERED, DeliveryStatus.EXHAUSTED] },
      createdAt: { lt: cutoff(now, days) },
    };
    return this.run(
      (take) => this.prisma.webhookDelivery.findMany({ where, select: { id: true }, take }),
      (ids) => this.prisma.webhookDelivery.deleteMany({ where: { id: { in: ids } } }),
    );
  }

  integrationEvents(now: Date, days: number): Promise<number> {
    const where: Prisma.IntegrationEventWhereInput = {
      status: { in: ['PROCESSED', 'SKIPPED', 'FAILED'] },
      receivedAt: { lt: cutoff(now, days) },
    };
    return this.run(
      (take) => this.prisma.integrationEvent.findMany({ where, select: { id: true }, take }),
      (ids) => this.prisma.integrationEvent.deleteMany({ where: { id: { in: ids } } }),
    );
  }

  linkClicks(now: Date): Promise<number> {
    const where = { clickedAt: { lt: cutoff(now, LINK_CLICKS_DAYS) } };
    return this.run(
      (take) => this.prisma.linkClick.findMany({ where, select: { id: true }, take }),
      (ids) => this.prisma.linkClick.deleteMany({ where: { id: { in: ids } } }),
    );
  }

  expiredTrackedLinks(now: Date): Promise<number> {
    const where = { expiresAt: { lt: cutoff(now, EXPIRED_TRACKED_LINK_GRACE_DAYS) } };
    return this.run(
      (take) => this.prisma.trackedLink.findMany({ where, select: { id: true }, take }),
      (ids) => this.prisma.trackedLink.deleteMany({ where: { id: { in: ids } } }),
    );
  }

  aiRuns(now: Date, days: number): Promise<number> {
    const where = { createdAt: { lt: cutoff(now, days) } };
    return this.run(
      (take) => this.prisma.aiRun.findMany({ where, select: { id: true }, take }),
      (ids) => this.prisma.aiRun.deleteMany({ where: { id: { in: ids } } }),
    );
  }

  auditLogs(now: Date, days: number): Promise<number> {
    const where = { createdAt: { lt: cutoff(now, days) } };
    return this.run(
      (take) => this.prisma.auditLog.findMany({ where, select: { id: true }, take }),
      (ids) => this.prisma.auditLog.deleteMany({ where: { id: { in: ids } } }),
    );
  }

  refreshSessions(now: Date): Promise<number> {
    const before = cutoff(now, REFRESH_SESSION_GRACE_DAYS);
    const where: Prisma.RefreshSessionWhereInput = {
      OR: [{ revokedAt: { lt: before } }, { expiresAt: { lt: before } }],
    };
    return this.run(
      (take) => this.prisma.refreshSession.findMany({ where, select: { id: true }, take }),
      (ids) => this.prisma.refreshSession.deleteMany({ where: { id: { in: ids } } }),
    );
  }

  verificationTokens(now: Date): Promise<number> {
    const where: Prisma.VerificationTokenWhereInput = {
      OR: [{ usedAt: { not: null } }, { expiresAt: { lt: now } }],
    };
    return this.run(
      (take) => this.prisma.verificationToken.findMany({ where, select: { id: true }, take }),
      (ids) => this.prisma.verificationToken.deleteMany({ where: { id: { in: ids } } }),
    );
  }

  // Events are removed explicitly before their messages so each statement stays small instead
  // of relying on one large cascading delete.
  async messages(where: Prisma.MessageWhereInput): Promise<{ messages: number; events: number }> {
    let events = 0;
    const messages = await this.run(
      (take) => this.prisma.message.findMany({ where, select: { id: true }, take }),
      async (ids) => {
        const removed = await this.prisma.messageEvent.deleteMany({
          where: { messageId: { in: ids } },
        });
        events += removed.count;
        await this.prisma.message.deleteMany({ where: { id: { in: ids } } });
      },
    );
    return { messages, events };
  }
}
