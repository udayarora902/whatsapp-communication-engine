import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ExecutionStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { PendingWait } from './engine/execution-engine.service';
import { ExecutionRepository } from './engine/execution-repository';
import { StepQueueService } from './engine/step-queue.service';

const LOCK_NAME = 'automation:reconciliation';
const RESUME_GRACE_MS = 2 * 60 * 1000;
const STALL_MS = 30 * 60 * 1000;
const BATCH = 200;

// Safety net for lost delayed jobs and crashed workers. Waits that passed their resume time are
// re-enqueued; executions that have not progressed for a long time are failed as STALLED.
@Injectable()
export class ReconciliationCron {
  private readonly logger = new Logger(ReconciliationCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly queue: StepQueueService,
    private readonly repo: ExecutionRepository,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async tick(): Promise<void> {
    const handle = await this.locks.acquire(LOCK_NAME, 4 * 60 * 1000);
    if (!handle) {
      return;
    }
    try {
      await this.run(new Date());
    } catch (error) {
      this.logger.error(`Reconciliation failed: ${(error as Error).message}`);
    } finally {
      await handle.release();
    }
  }

  async run(now: Date): Promise<{ resumed: number; stalled: number }> {
    const resumed = await this.resumeOverdueWaits(now);
    const stalled = await this.failStalled(now);
    if (resumed > 0 || stalled > 0) {
      this.logger.warn(
        `Reconciliation resumed ${resumed} waits and failed ${stalled} stalled executions`,
      );
    }
    return { resumed, stalled };
  }

  private async resumeOverdueWaits(now: Date): Promise<number> {
    const overdue = await this.prisma.workflowExecution.findMany({
      where: {
        status: ExecutionStatus.WAITING,
        resumeAt: { lt: new Date(now.getTime() - RESUME_GRACE_MS) },
      },
      select: { id: true, stepCount: true, currentNodeId: true, context: true },
      take: BATCH,
    });
    let resumed = 0;
    for (const execution of overdue) {
      const sequence = execution.stepCount + 1;
      if (!execution.currentNodeId || (await this.queue.isStepPending(execution.id, sequence))) {
        continue;
      }
      const waiting = (execution.context as { waitingFor?: PendingWait }).waitingFor;
      const payload = {
        executionId: execution.id,
        nodeId: waiting?.nodeId ?? execution.currentNodeId,
        sequence,
      };
      if (waiting) {
        await this.queue.enqueueWaitTimeout(payload, 0);
      } else {
        await this.queue.enqueueStep(payload, { replace: true });
      }
      resumed += 1;
    }
    return resumed;
  }

  private async failStalled(now: Date): Promise<number> {
    const stalled = await this.prisma.workflowExecution.findMany({
      where: {
        status: ExecutionStatus.RUNNING,
        updatedAt: { lt: new Date(now.getTime() - STALL_MS) },
      },
      select: { id: true },
      take: BATCH,
    });
    let count = 0;
    for (const { id } of stalled) {
      const execution = await this.repo.load(id);
      if (!execution || execution.status !== ExecutionStatus.RUNNING) {
        continue;
      }
      await this.repo.failOutright(execution, 'STALLED');
      count += 1;
    }
    return count;
  }
}
