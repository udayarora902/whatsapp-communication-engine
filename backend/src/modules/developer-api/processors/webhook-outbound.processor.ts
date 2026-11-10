import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { DeliveryStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { HttpClientService } from '../../../infra/http/http-client.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { QUEUES } from '../../../infra/queue/queue-names';
import { NotificationsService } from '../../notifications/notifications.service';
import { WebhookJobData } from '../webhook-deliveries.service';
import { splitPayload, withMeta } from '../webhook-delivery-meta';
import {
  DISABLE_AFTER_FAILURES,
  MAX_DELIVERY_ATTEMPTS,
  nextAttemptDelayMs,
  truncateBody,
} from '../webhook-delivery-schedule';
import {
  DELIVERY_HEADER,
  EVENT_HEADER,
  SIGNATURE_HEADER,
  signWebhookPayload,
  TIMESTAMP_HEADER,
} from '../webhook-signature';
import { WebhookSubscriptionsService } from '../webhook-subscriptions.service';
import { allowPrivateWebhookTargets } from '../webhook-target.policy';

export type DeliveryOutcome = 'DELIVERED' | 'RETRY_SCHEDULED' | 'EXHAUSTED' | 'SKIPPED';

// The processor owns the retry schedule: each job is a single attempt (no BullMQ retries and no
// HTTP client retries), and a failed attempt persists its state then enqueues the next attempt
// as a new delayed job.
@Processor(QUEUES.WEBHOOK_OUTBOUND, { concurrency: 10 })
export class WebhookOutboundProcessor extends WorkerHost {
  private readonly logger = new Logger(WebhookOutboundProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly http: HttpClientService,
    private readonly subscriptions: WebhookSubscriptionsService,
    private readonly notifications: NotificationsService,
    @InjectQueue(QUEUES.WEBHOOK_OUTBOUND) private readonly queue: Queue<WebhookJobData>,
  ) {
    super();
  }

  async process(job: Job<WebhookJobData>): Promise<{ outcome: DeliveryOutcome }> {
    return { outcome: await this.deliver(job.data.deliveryId) };
  }

  async deliver(deliveryId: string): Promise<DeliveryOutcome> {
    const delivery = await this.prisma.webhookDelivery.findUnique({
      where: { id: deliveryId },
      include: { subscription: true },
    });
    if (
      !delivery ||
      delivery.status === DeliveryStatus.DELIVERED ||
      delivery.status === DeliveryStatus.EXHAUSTED
    ) {
      return 'SKIPPED';
    }
    const subscription = delivery.subscription;
    if (!subscription.isActive && delivery.eventType !== 'webhook.test') {
      await this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.FAILED,
          error: 'Subscription is disabled',
          nextAttemptAt: null,
        },
      });
      return 'SKIPPED';
    }
    const { envelope } = splitPayload(delivery.payload);
    const body = JSON.stringify(envelope);
    const timestamp = Math.floor(Date.now() / 1000);
    const bundle = this.subscriptions.readBundle(subscription);
    const signature = signWebhookPayload(bundle.secret, body, timestamp);
    const attempt = delivery.attemptCount + 1;
    let status: number | undefined;
    let responseBody: string | undefined;
    let error: string | undefined;
    const startedAt = performance.now();
    try {
      const privateAllowed = allowPrivateWebhookTargets();
      const response = await this.http.requestJson(subscription.url, {
        method: 'POST',
        body,
        // Custom headers go first so the platform headers below always win.
        headers: {
          ...bundle.headers,
          'content-type': 'application/json',
          'user-agent': 'WhatsApp-Communication-Engine-Webhooks/1.0',
          [EVENT_HEADER]: delivery.eventType,
          [DELIVERY_HEADER]: delivery.id,
          [TIMESTAMP_HEADER]: String(timestamp),
          [SIGNATURE_HEADER]: signature,
        },
        timeoutMs: 10000,
        retries: 0,
        enforcePublicTarget: !privateAllowed,
        allowHttp: privateAllowed,
      });
      status = response.status;
      responseBody = response.rawBody;
    } catch (caught) {
      error = (caught as Error).message;
    }
    const payload = withMeta(envelope, {
      durationMs: Math.round(performance.now() - startedAt),
      attemptedAt: new Date().toISOString(),
    });

    if (status !== undefined && status >= 200 && status < 300) {
      await this.prisma.$transaction([
        this.prisma.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.DELIVERED,
            attemptCount: attempt,
            payload,
            responseStatus: status,
            responseBody: truncateBody(responseBody),
            error: null,
            deliveredAt: new Date(),
            nextAttemptAt: null,
          },
        }),
        this.prisma.webhookSubscription.update({
          where: { id: subscription.id },
          data: { failureCount: 0, lastDeliveredAt: new Date() },
        }),
      ]);
      return 'DELIVERED';
    }

    const failure = error ?? `Endpoint responded with status ${status}`;
    const delay = nextAttemptDelayMs(attempt);
    if (delay !== null && attempt < MAX_DELIVERY_ATTEMPTS) {
      const nextAttemptAt = new Date(Date.now() + delay);
      await this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.FAILED,
          attemptCount: attempt,
          payload,
          responseStatus: status ?? null,
          responseBody: truncateBody(responseBody),
          error: failure.slice(0, 1000),
          nextAttemptAt,
        },
      });
      await this.queue.add(
        'deliver',
        { deliveryId: delivery.id },
        { jobId: `delivery:${delivery.id}:attempt-${attempt + 1}`, delay, attempts: 1 },
      );
      return 'RETRY_SCHEDULED';
    }

    await this.prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: DeliveryStatus.EXHAUSTED,
        attemptCount: attempt,
        payload,
        responseStatus: status ?? null,
        responseBody: truncateBody(responseBody),
        error: failure.slice(0, 1000),
        nextAttemptAt: null,
      },
    });
    await this.recordExhaustion(subscription.id, subscription.organizationId, subscription.url);
    return 'EXHAUSTED';
  }

  private async recordExhaustion(
    subscriptionId: string,
    organizationId: string,
    url: string,
  ): Promise<void> {
    const updated = await this.prisma.webhookSubscription.update({
      where: { id: subscriptionId },
      data: { failureCount: { increment: 1 } },
    });
    if (updated.failureCount < DISABLE_AFTER_FAILURES || !updated.isActive) {
      return;
    }
    await this.prisma.webhookSubscription.update({
      where: { id: subscriptionId },
      data: { isActive: false, disabledAt: new Date() },
    });
    this.logger.warn(`Webhook subscription ${subscriptionId} disabled after repeated failures`);
    await this.notifications.notify({
      organizationId,
      type: 'webhook.subscription_disabled',
      title: 'Webhook endpoint disabled',
      body: `Deliveries to ${new URL(url).host} failed ${DISABLE_AFTER_FAILURES} times in a row, so the subscription was disabled.`,
      data: { subscriptionId },
    });
  }
}
