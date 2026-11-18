import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ActorType, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RetentionDeleters } from './retention-deleters';
import {
  BatchDeleteOptions,
  cutoff,
  isValidMessagesDays,
  PlatformRetention,
  RETENTION_BATCH_SIZE,
  RETENTION_PAUSE_MS,
} from './retention-policy';

export interface RetentionRunResult {
  startedAt: string;
  durationMs: number;
  deleted: Record<string, number>;
}

@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  platformRetention(): PlatformRetention {
    return {
      messagesDays: this.config.get<number>('retention.messagesDays') ?? 730,
      auditLogsDays: this.config.get<number>('retention.auditLogsDays') ?? 365,
      webhookDeliveriesDays: this.config.get<number>('retention.webhookDeliveriesDays') ?? 30,
      integrationEventsDays: this.config.get<number>('retention.integrationEventsDays') ?? 90,
      aiRunsDays: this.config.get<number>('retention.aiRunsDays') ?? 180,
    };
  }

  async run(
    now = new Date(),
    options: BatchDeleteOptions = { batchSize: RETENTION_BATCH_SIZE, pauseMs: RETENTION_PAUSE_MS },
  ): Promise<RetentionRunResult> {
    const started = Date.now();
    const policy = this.platformRetention();
    const del = new RetentionDeleters(this.prisma, options);
    const deleted: Record<string, number> = {};
    deleted.idempotencyKeys = await del.idempotencyKeys(now);
    deleted.processedWebhookEvents = await del.processedWebhookEvents(now);
    deleted.webhookDeliveries = await del.webhookDeliveries(now, policy.webhookDeliveriesDays);
    deleted.integrationEvents = await del.integrationEvents(now, policy.integrationEventsDays);
    deleted.aiRuns = await del.aiRuns(now, policy.aiRunsDays);
    deleted.linkClicks = await del.linkClicks(now);
    deleted.expiredTrackedLinks = await del.expiredTrackedLinks(now);
    deleted.auditLogs = await del.auditLogs(now, policy.auditLogsDays);
    deleted.refreshSessions = await del.refreshSessions(now);
    deleted.verificationTokens = await del.verificationTokens(now);
    const messageCounts = await this.purgeMessages(del, now, policy.messagesDays);
    deleted.messages = messageCounts.messages;
    deleted.messageEvents = messageCounts.events;

    const result: RetentionRunResult = {
      startedAt: now.toISOString(),
      durationMs: Date.now() - started,
      deleted,
    };
    this.logger.log({ deleted, durationMs: result.durationMs }, 'Retention run completed');
    await this.audit.record({
      organizationId: null,
      actorType: ActorType.SYSTEM,
      action: 'maintenance.retention.completed',
      resourceType: 'maintenance',
      metadata: { deleted, durationMs: result.durationMs },
    });
    return result;
  }

  // Organizations with an override are purged with their own cutoff; everyone else shares the
  // platform default in one pass that excludes the overridden organizations.
  private async purgeMessages(
    del: RetentionDeleters,
    now: Date,
    defaultDays: number,
  ): Promise<{ messages: number; events: number }> {
    const overrides = await this.loadMessageOverrides();
    const totals = { messages: 0, events: 0 };
    for (const { organizationId, days } of overrides) {
      const counts = await del.messages({ organizationId, createdAt: { lt: cutoff(now, days) } });
      totals.messages += counts.messages;
      totals.events += counts.events;
    }
    const excluded = overrides.map((o) => o.organizationId);
    const counts = await del.messages({
      createdAt: { lt: cutoff(now, defaultDays) },
      ...(excluded.length > 0 ? { organizationId: { notIn: excluded } } : {}),
    });
    totals.messages += counts.messages;
    totals.events += counts.events;
    return totals;
  }

  private async loadMessageOverrides(): Promise<Array<{ organizationId: string; days: number }>> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string; days: unknown }>>(Prisma.sql`
      SELECT id, (settings #> '{retention,messagesDays}') AS days
      FROM organizations
      WHERE settings #> '{retention,messagesDays}' IS NOT NULL`);
    return rows
      .filter((row) => isValidMessagesDays(row.days))
      .map((row) => ({ organizationId: row.id, days: row.days as number }));
  }
}
