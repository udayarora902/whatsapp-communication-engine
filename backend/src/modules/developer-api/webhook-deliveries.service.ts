import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { DeliveryStatus, Prisma, WebhookDelivery } from '@prisma/client';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { QUEUES } from '../../infra/queue/queue-names';
import { paginate } from '../../common/dto/pagination.dto';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { WebhookDeliveriesQueryDto } from './dto/webhook-subscriptions.dto';
import { WEBHOOK_SCHEMA_VERSION } from './event-catalog';
import { presentDelivery, PresentedDelivery, splitPayload } from './webhook-delivery-meta';
import { WebhookSubscriptionsService } from './webhook-subscriptions.service';

export interface WebhookEnvelope {
  id: string;
  type: string;
  schemaVersion: number;
  createdAt: string;
  organizationId: string;
  data: Record<string, unknown>;
}

export interface WebhookJobData {
  deliveryId: string;
}

export const TEST_EVENT = 'webhook.test';

@Injectable()
export class WebhookDeliveriesService {
  private readonly logger = new Logger(WebhookDeliveriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: WebhookSubscriptionsService,
    @InjectQueue(QUEUES.WEBHOOK_OUTBOUND) private readonly queue: Queue<WebhookJobData>,
  ) {}

  // Fans one domain event out to every active subscription of the tenant that asked for it. The
  // envelope id is generated once per occurrence so receivers see the same id for all
  // subscriptions, retries and replays of the event.
  async dispatch(
    organizationId: string,
    type: string,
    occurredAt: string,
    data: Record<string, unknown>,
  ): Promise<WebhookDelivery[]> {
    const subscriptions = await this.prisma.webhookSubscription.findMany({
      where: { organizationId, isActive: true, events: { has: type } },
      select: { id: true },
      take: 100,
    });
    if (subscriptions.length === 0) {
      return [];
    }
    const envelope: WebhookEnvelope = {
      id: randomUUID(),
      type,
      schemaVersion: WEBHOOK_SCHEMA_VERSION,
      createdAt: occurredAt,
      organizationId,
      data,
    };
    const created: WebhookDelivery[] = [];
    for (const subscription of subscriptions) {
      created.push(await this.createAndEnqueue(subscription.id, envelope, envelope.id));
    }
    return created;
  }

  async list(organizationId: string, subscriptionId: string, query: WebhookDeliveriesQueryDto) {
    await this.subscriptions.getEntity(organizationId, subscriptionId);
    const where: Prisma.WebhookDeliveryWhereInput = { subscriptionId, status: query.status };
    const [items, total] = await Promise.all([
      this.prisma.webhookDelivery.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.webhookDelivery.count({ where }),
    ]);
    return paginate(items.map(presentDelivery), total, query);
  }

  // The schema keeps (subscriptionId, eventId) unique, so a replay gets a fresh row id and eventId
  // column while the envelope (and therefore the id the receiver sees) stays identical.
  async replay(
    organizationId: string,
    subscriptionId: string,
    deliveryId: string,
  ): Promise<PresentedDelivery> {
    await this.subscriptions.getEntity(organizationId, subscriptionId);
    const original = await this.prisma.webhookDelivery.findFirst({
      where: { id: deliveryId, subscriptionId },
    });
    if (!original) {
      throw new NotFoundDomainError('Webhook delivery', deliveryId);
    }
    // Envelopes stored before schema versioning get the current version on replay.
    const { envelope } = splitPayload(original.payload);
    const replayed = {
      ...envelope,
      schemaVersion: envelope.schemaVersion ?? WEBHOOK_SCHEMA_VERSION,
    } as unknown as WebhookEnvelope;
    return presentDelivery(await this.createAndEnqueue(subscriptionId, replayed, randomUUID()));
  }

  async sendTest(organizationId: string, subscriptionId: string): Promise<PresentedDelivery> {
    await this.subscriptions.getEntity(organizationId, subscriptionId);
    const envelope: WebhookEnvelope = {
      id: randomUUID(),
      type: TEST_EVENT,
      schemaVersion: WEBHOOK_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      organizationId,
      data: { message: 'This is a test event from WhatsApp Communication Engine.' },
    };
    return presentDelivery(await this.createAndEnqueue(subscriptionId, envelope, envelope.id));
  }

  private async createAndEnqueue(
    subscriptionId: string,
    envelope: WebhookEnvelope,
    eventId: string,
  ): Promise<WebhookDelivery> {
    const delivery = await this.prisma.webhookDelivery.create({
      data: {
        subscriptionId,
        eventId,
        eventType: envelope.type,
        payload: envelope as unknown as Prisma.InputJsonObject,
        status: DeliveryStatus.PENDING,
        nextAttemptAt: new Date(),
      },
    });
    await this.queue.add(
      'deliver',
      { deliveryId: delivery.id },
      { jobId: `delivery:${delivery.id}:attempt-1`, attempts: 1 },
    );
    return delivery;
  }
}
