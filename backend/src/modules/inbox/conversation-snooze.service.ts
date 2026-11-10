import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConversationStatus, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { asRecord, toJson } from './inbox.types';
import { utcTimestamp } from '../messaging/sql-time';

const SNOOZE_LOCK = 'inbox:snooze-sweep';
const SNOOZE_BATCH = 200;

interface ExpiredRow {
  id: string;
  organizationId: string;
  assigneeId: string | null;
  metadata: Prisma.JsonValue;
}

// Snooze expiry. Writes use the snoozedUntil column; rows snoozed before the column existed only
// carry metadata.snoozedUntil, which is still honoured as a fallback.
export function readSnoozedUntil(conversation: {
  snoozedUntil: Date | null;
  metadata: unknown;
}): Date | null {
  if (conversation.snoozedUntil) {
    return conversation.snoozedUntil;
  }
  const legacy = asRecord(conversation.metadata).snoozedUntil;
  if (typeof legacy !== 'string') {
    return null;
  }
  const parsed = new Date(legacy);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

@Injectable()
export class ConversationSnoozeService {
  private readonly logger = new Logger(ConversationSnoozeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly notifications: NotificationsService,
    private readonly events: DomainEventPublisher,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(): Promise<number> {
    const lock = await this.locks.acquire(SNOOZE_LOCK, 55000);
    if (!lock) {
      return 0;
    }
    try {
      return await this.reopenExpired();
    } catch (error) {
      this.logger.error(`Snooze sweep failed: ${(error as Error).message}`);
      return 0;
    } finally {
      await lock.release();
    }
  }

  async reopenExpired(now: Date = new Date()): Promise<number> {
    // The legacy value is only cast when it looks like an ISO timestamp so one corrupt row cannot
    // make the whole query fail.
    const rows = await this.prisma.$queryRaw<ExpiredRow[]>(Prisma.sql`
      SELECT "id", "organizationId", "assigneeId", "metadata"
      FROM "conversations"
      WHERE "status" = 'SNOOZED'
        AND (
          "snoozedUntil" <= ${utcTimestamp(now)}
          OR (
            "snoozedUntil" IS NULL
            AND ("metadata" ->> 'snoozedUntil') ~ '^\\d{4}-\\d{2}-\\d{2}T'
            AND ("metadata" ->> 'snoozedUntil')::timestamptz <= ${now}
          )
        )
      ORDER BY "snoozedUntil" ASC NULLS LAST
      LIMIT ${SNOOZE_BATCH}`);
    let reopened = 0;
    for (const row of rows) {
      const metadata = { ...asRecord(row.metadata) };
      delete metadata.snoozedUntil;
      const result = await this.prisma.conversation.updateMany({
        where: {
          id: row.id,
          organizationId: row.organizationId,
          status: ConversationStatus.SNOOZED,
        },
        data: {
          status: ConversationStatus.OPEN,
          snoozedUntil: null,
          metadata: toJson(metadata),
          version: { increment: 1 },
        },
      });
      if (result.count === 0) {
        continue;
      }
      reopened += 1;
      this.events.publish(EVENTS.CONVERSATION_UPDATED, row.organizationId, {
        conversationId: row.id,
        changes: { status: ConversationStatus.OPEN, snoozeExpired: true },
      });
      if (row.assigneeId) {
        await this.notifications.notify({
          organizationId: row.organizationId,
          userId: row.assigneeId,
          type: 'conversation.snooze_expired',
          title: 'Snoozed conversation is open again',
          data: { conversationId: row.id },
        });
      }
    }
    return reopened;
  }
}
