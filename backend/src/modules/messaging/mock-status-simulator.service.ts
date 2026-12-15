import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProviderKind } from '@prisma/client';
import { Queue } from 'bullmq';
import { QUEUES } from '../../infra/queue/queue-names';
import { buildMockStatusPayload } from '../channels/providers/mock/mock-webhook.builder';
import { buildWebhookJobId, WebhookInboundJobData } from './webhook-jobs';

// Delays after acceptance at which the mock channel reports each status.
export const MOCK_STATUS_STEPS = [
  { status: 'delivered', delayMs: 1500 },
  { status: 'read', delayMs: 4000 },
] as const;

// When MOCK_AUTO_STATUS is on, a message accepted by the mock channel later reports delivered and
// read through the webhook inbound queue, so the same parser and status handler as Meta run. Tests
// leave it off and post statuses themselves.
@Injectable()
export class MockStatusSimulator {
  private readonly logger = new Logger(MockStatusSimulator.name);

  constructor(
    @InjectQueue(QUEUES.WEBHOOK_INBOUND) private readonly queue: Queue<WebhookInboundJobData>,
    private readonly config: ConfigService,
  ) {}

  get enabled(): boolean {
    return (
      this.config.get<boolean>('integrations.mockAutoStatus') === true &&
      this.config.get<string>('env') !== 'production'
    );
  }

  async schedule(
    channel: { id: string; externalId: string | null },
    providerMessageId: string,
    now = new Date(),
  ): Promise<void> {
    if (!this.enabled) {
      return;
    }
    try {
      for (const step of MOCK_STATUS_STEPS) {
        const body = buildMockStatusPayload({
          phoneNumberId: channel.externalId ?? channel.id,
          providerMessageId,
          status: step.status,
          timestamp: new Date(now.getTime() + step.delayMs),
        });
        await this.queue.add(
          'inbound',
          {
            provider: ProviderKind.MOCK,
            body,
            channelId: channel.id,
            receivedAt: new Date(now.getTime() + step.delayMs).toISOString(),
          },
          {
            jobId: buildWebhookJobId(ProviderKind.MOCK, JSON.stringify(body)),
            delay: step.delayMs,
            attempts: 3,
            backoff: { type: 'exponential', delay: 1000 },
          },
        );
      }
    } catch (error) {
      // A simulated status is a convenience; never fail a send because it could not be queued.
      this.logger.warn({ err: error, providerMessageId }, 'Could not queue mock statuses');
    }
  }
}
