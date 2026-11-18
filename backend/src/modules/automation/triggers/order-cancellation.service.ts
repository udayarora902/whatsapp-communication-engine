import { Injectable, Logger } from '@nestjs/common';
import { ExecutionStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ORDER_PROGRESS_EVENTS } from '../../integrations/commerce-events';
import { StepQueueService } from '../engine/step-queue.service';

const ACTIVE: ExecutionStatus[] = [ExecutionStatus.RUNNING, ExecutionStatus.WAITING];
const BATCH = 200;
export const ORDER_CANCELLED_ERROR = 'ORDER_CANCELLED';
// Context key written by shopify_cancel_order so the flow that cancelled the order keeps running
// (for example to tag it) when Shopify echoes the cancellation back as a webhook.
export const CANCELLED_BY_FLOW_KEY = 'orderCancelledByFlow';

// Stops order flows once the order is cancelled so customers never get a late confirmation,
// shipping or review message for an order that no longer exists.
@Injectable()
export class OrderCancellationService {
  private readonly logger = new Logger(OrderCancellationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: StepQueueService,
  ) {}

  async cancelForOrder(organizationId: string, orderId: string): Promise<number> {
    const executions = await this.prisma.workflowExecution.findMany({
      where: {
        organizationId,
        status: { in: ACTIVE },
        triggerEvent: { path: ['payload', 'orderId'], equals: orderId },
      },
      select: { id: true, stepCount: true, context: true, triggerEvent: true },
      take: BATCH,
    });
    let cancelled = 0;
    for (const execution of executions) {
      const trigger = execution.triggerEvent as { name?: string };
      const context = (execution.context ?? {}) as Record<string, unknown>;
      if (!ORDER_PROGRESS_EVENTS.includes(String(trigger.name))) continue;
      if (context[CANCELLED_BY_FLOW_KEY] === orderId) continue;
      const result = await this.prisma.workflowExecution.updateMany({
        where: { id: execution.id, organizationId, status: { in: ACTIVE } },
        data: {
          status: ExecutionStatus.CANCELLED,
          error: ORDER_CANCELLED_ERROR,
          finishedAt: new Date(),
          resumeAt: null,
        },
      });
      if (result.count > 0) {
        cancelled += 1;
        // Best effort; a job that slips through exits on the engine's status check.
        await this.queue.removePendingSteps(execution.id, execution.stepCount + 1);
      }
    }
    if (cancelled > 0) {
      this.logger.log(`Cancelled ${cancelled} executions for cancelled order ${orderId}`);
    }
    return cancelled;
  }
}
