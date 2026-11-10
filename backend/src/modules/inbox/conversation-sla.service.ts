import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { NotificationsService } from '../notifications/notifications.service';
import { InboxSettingsService } from './inbox-settings.service';
import { asRecord, toJson } from './inbox.types';
import { computeSlaDueAt } from './sla';
import { TeamsService } from './teams.service';
import { utcTimestamp } from '../messaging/sql-time';

const SWEEP_LOCK = 'inbox:sla-sweep';
const SWEEP_BATCH = 200;

interface BreachedRow {
  id: string;
  organizationId: string;
  assigneeId: string | null;
  teamId: string | null;
  dueAt: Date;
  metadata: Prisma.JsonValue;
}

@Injectable()
export class ConversationSlaService {
  private readonly logger = new Logger(ConversationSlaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly settings: InboxSettingsService,
    private readonly teams: TeamsService,
    private readonly notifications: NotificationsService,
    private readonly events: DomainEventPublisher,
  ) {}

  // The first response clock starts when the customer first writes and is not restarted by
  // later inbound messages, so an existing due date is kept.
  async ensureFirstResponseDue(
    organizationId: string,
    conversation: { id: string; firstResponseAt: Date | null; slaDueAt: Date | null },
    from: Date = new Date(),
  ): Promise<Date | null> {
    if (conversation.firstResponseAt || conversation.slaDueAt) {
      return conversation.slaDueAt;
    }
    const settings = await this.settings.get(organizationId);
    const dueAt = computeSlaDueAt(from, settings.firstResponseSlaMinutes);
    if (!dueAt) {
      return null;
    }
    await this.prisma.conversation.updateMany({
      where: { id: conversation.id, organizationId, slaDueAt: null, firstResponseAt: null },
      data: { slaDueAt: dueAt },
    });
    return dueAt;
  }

  // Used when an agent reopens a conversation; inbound reopen and creation are handled in
  // ConversationsCoreService so they also work in the worker process.
  async resolutionDueAt(organizationId: string, from: Date = new Date()): Promise<Date | null> {
    const settings = await this.settings.get(organizationId);
    return computeSlaDueAt(from, settings.resolutionSlaMinutes);
  }

  // Only the API process hosts the inbox module, so the sweep runs here behind a lock that keeps
  // multiple replicas from flagging the same conversations twice.
  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(): Promise<number> {
    const lock = await this.locks.acquire(SWEEP_LOCK, 55000);
    if (!lock) {
      return 0;
    }
    try {
      return (await this.flagBreaches()) + (await this.flagResolutionBreaches());
    } catch (error) {
      this.logger.error(`SLA sweep failed: ${(error as Error).message}`);
      return 0;
    } finally {
      await lock.release();
    }
  }

  // The metadata key is still checked and written so readers that predate the column keep working.
  async flagBreaches(now: Date = new Date()): Promise<number> {
    const rows = await this.prisma.$queryRaw<BreachedRow[]>(Prisma.sql`
      SELECT "id", "organizationId", "assigneeId", "teamId", "slaDueAt" AS "dueAt", "metadata"
      FROM "conversations"
      WHERE "slaDueAt" < ${utcTimestamp(now)}
        AND "firstResponseAt" IS NULL
        AND "status" = 'OPEN'
        AND "firstResponseBreachedAt" IS NULL
        AND ("metadata" ->> 'slaBreachedAt') IS NULL
      ORDER BY "slaDueAt" ASC
      LIMIT ${SWEEP_BATCH}`);
    let flagged = 0;
    for (const row of rows) {
      const metadata = { ...asRecord(row.metadata), slaBreachedAt: now.toISOString() };
      const result = await this.prisma.conversation.updateMany({
        where: {
          id: row.id,
          organizationId: row.organizationId,
          firstResponseAt: null,
          firstResponseBreachedAt: null,
        },
        data: { firstResponseBreachedAt: now, metadata: toJson(metadata) },
      });
      if (result.count === 0) {
        continue;
      }
      flagged += 1;
      await this.notifyBreach(row, 'conversation.sla_breached', 'First response SLA breached', {
        slaDueAt: row.dueAt.toISOString(),
      });
      this.events.publish(EVENTS.CONVERSATION_UPDATED, row.organizationId, {
        conversationId: row.id,
        changes: { slaBreachedAt: now.toISOString(), firstResponseBreachedAt: now.toISOString() },
      });
    }
    return flagged;
  }

  // Resolution breaches count for every unresolved state, including snoozed and pending, because
  // the customer is still waiting for an outcome.
  async flagResolutionBreaches(now: Date = new Date()): Promise<number> {
    const rows = await this.prisma.$queryRaw<BreachedRow[]>(Prisma.sql`
      SELECT "id", "organizationId", "assigneeId", "teamId", "resolutionDueAt" AS "dueAt", "metadata"
      FROM "conversations"
      WHERE "resolutionDueAt" < ${utcTimestamp(now)}
        AND "resolutionBreachedAt" IS NULL
        AND "resolvedAt" IS NULL
        AND "status" IN ('OPEN', 'PENDING', 'SNOOZED')
      ORDER BY "resolutionDueAt" ASC
      LIMIT ${SWEEP_BATCH}`);
    let flagged = 0;
    for (const row of rows) {
      const result = await this.prisma.conversation.updateMany({
        where: {
          id: row.id,
          organizationId: row.organizationId,
          resolutionBreachedAt: null,
          resolvedAt: null,
        },
        data: { resolutionBreachedAt: now },
      });
      if (result.count === 0) {
        continue;
      }
      flagged += 1;
      await this.notifyBreach(
        row,
        'conversation.resolution_sla_breached',
        'Resolution SLA breached',
        {
          resolutionDueAt: row.dueAt.toISOString(),
        },
      );
      this.events.publish(EVENTS.CONVERSATION_UPDATED, row.organizationId, {
        conversationId: row.id,
        changes: { resolutionBreachedAt: now.toISOString() },
      });
    }
    return flagged;
  }

  // The assignee and every lead of the owning team are told, deduplicated.
  private async notifyBreach(
    row: BreachedRow,
    type: string,
    title: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    const recipients = new Set<string>();
    if (row.assigneeId) {
      recipients.add(row.assigneeId);
    }
    if (row.teamId) {
      for (const lead of await this.teams.leadUserIds(row.organizationId, row.teamId)) {
        recipients.add(lead);
      }
    }
    for (const userId of recipients) {
      await this.notifications.notify({
        organizationId: row.organizationId,
        userId,
        type,
        title,
        data: { conversationId: row.id, ...data },
      });
    }
  }
}
