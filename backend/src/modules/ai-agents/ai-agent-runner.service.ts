import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { QUEUES } from '../../infra/queue/queue-names';
import { AiAgentRunnerPort, AiInboundHandlingInput } from './ai-agents.contracts';

// BullMQ only accepts custom job ids containing colons when they split into exactly three parts.
export function aiJobId(conversationId: string, messageId: string): string {
  return `ai:${conversationId}:${messageId}`;
}

@Injectable()
export class AiAgentRunnerService implements AiAgentRunnerPort {
  constructor(@InjectQueue(QUEUES.AI) private readonly queue: Queue<AiInboundHandlingInput>) {}

  async enqueueInboundHandling(input: AiInboundHandlingInput): Promise<void> {
    await this.queue.add('handle-inbound', input, {
      jobId: aiJobId(input.conversationId, input.messageId),
      attempts: 3,
      backoff: { type: 'exponential', delay: 3000 },
    });
  }
}
