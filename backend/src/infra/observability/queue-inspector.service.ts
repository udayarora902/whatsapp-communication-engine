import { getQueueToken } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Queue } from 'bullmq';
import { ALL_QUEUES, QueueName } from '../queue/queue-names';

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

export const QUEUE_STATES: Array<keyof QueueCounts> = ['waiting', 'active', 'delayed', 'failed'];

// Resolves the BullMQ queues registered by QueueModule lazily, so this service works in both the
// API and worker processes without importing every queue token by hand.
@Injectable()
export class QueueInspector {
  private readonly logger = new Logger(QueueInspector.name);
  private resolved?: Array<{ name: QueueName; queue: Queue }>;

  constructor(private readonly moduleRef: ModuleRef) {}

  queues(): Array<{ name: QueueName; queue: Queue }> {
    if (!this.resolved) {
      this.resolved = [];
      for (const name of ALL_QUEUES) {
        try {
          const queue = this.moduleRef.get<Queue>(getQueueToken(name), { strict: false });
          this.resolved.push({ name, queue });
        } catch {
          this.logger.debug(`Queue ${name} is not registered in this process`);
        }
      }
    }
    return this.resolved;
  }

  async counts(): Promise<Array<{ name: QueueName; counts: QueueCounts }>> {
    return Promise.all(
      this.queues().map(async ({ name, queue }) => {
        const raw = await queue.getJobCounts(...QUEUE_STATES);
        return {
          name,
          counts: {
            waiting: raw.waiting ?? 0,
            active: raw.active ?? 0,
            delayed: raw.delayed ?? 0,
            failed: raw.failed ?? 0,
          },
        };
      }),
    );
  }

  // All queues share one Redis connection config, so pinging the first client proves
  // connectivity for the queue layer as a whole.
  async ping(): Promise<boolean> {
    const first = this.queues()[0];
    if (!first) {
      return false;
    }
    try {
      const client = (await first.queue.client) as unknown as { ping(): Promise<string> };
      return (await client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }
}
