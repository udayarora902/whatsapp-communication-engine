import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { WorkflowStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../../infra/redis/distributed-lock.service';
import { SegmentsService } from '../../segments/segments.service';
import { cronMatches, minuteKey } from './cron-matcher';
import { scheduledDedupeKey } from './dedupe-key';
import { ExecutionStarterService } from './execution-starter.service';

const LOCK_NAME = 'automation:scheduled-triggers';
const BATCH = 100;

@Injectable()
export class ScheduledTriggerCron {
  private readonly logger = new Logger(ScheduledTriggerCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly segments: SegmentsService,
    private readonly starter: ExecutionStarterService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick(): Promise<void> {
    const handle = await this.locks.acquire(LOCK_NAME, 55000);
    if (!handle) {
      return;
    }
    try {
      await this.runForMinute(new Date());
    } catch (error) {
      this.logger.error(`Scheduled trigger tick failed: ${(error as Error).message}`);
    } finally {
      await handle.release();
    }
  }

  // Visible for tests. Starts one execution per segment member for every schedule matching the minute.
  async runForMinute(now: Date): Promise<number> {
    const minute = minuteKey(now);
    let started = 0;
    let cursor: string | undefined;
    for (;;) {
      const workflows = await this.prisma.workflow.findMany({
        where: {
          triggerType: 'scheduled',
          status: WorkflowStatus.ACTIVE,
          deletedAt: null,
          activeVersionId: { not: null },
        },
        select: {
          id: true,
          organizationId: true,
          triggerConfig: true,
          organization: { select: { timezone: true } },
          activeVersion: { select: { id: true, definition: true } },
        },
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      for (const workflow of workflows) {
        const config = workflow.triggerConfig as { cron?: string; segmentId?: string };
        const definition = workflow.activeVersion?.definition as
          { entryNodeId?: string } | undefined;
        if (
          !config.cron ||
          !config.segmentId ||
          !workflow.activeVersion ||
          !definition?.entryNodeId
        ) {
          continue;
        }
        if (!cronMatches(config.cron, now, workflow.organization.timezone)) {
          continue;
        }
        started += await this.startForSegment(workflow.organizationId, {
          workflowId: workflow.id,
          versionId: workflow.activeVersion.id,
          entryNodeId: definition.entryNodeId,
          segmentId: config.segmentId,
          minute,
        });
      }
      if (workflows.length < BATCH) {
        break;
      }
      cursor = workflows[workflows.length - 1].id;
    }
    return started;
  }

  private async startForSegment(
    organizationId: string,
    input: {
      workflowId: string;
      versionId: string;
      entryNodeId: string;
      segmentId: string;
      minute: string;
    },
  ): Promise<number> {
    let started = 0;
    try {
      for await (const batch of this.segments.resolveContactIds(organizationId, {
        segmentId: input.segmentId,
      })) {
        for (const contactId of batch) {
          const result = await this.starter.start({
            organizationId,
            workflowId: input.workflowId,
            versionId: input.versionId,
            entryNodeId: input.entryNodeId,
            contactId,
            triggerEvent: {
              name: 'scheduled',
              occurredAt: input.minute,
              payload: { contactId, segmentId: input.segmentId, minute: input.minute },
            },
            dedupeKey: scheduledDedupeKey(input.workflowId, contactId, input.minute),
          });
          if (result) started += 1;
        }
      }
    } catch (error) {
      this.logger.error(
        `Scheduled workflow ${input.workflowId} failed to enumerate segment: ${(error as Error).message}`,
      );
    }
    return started;
  }
}
