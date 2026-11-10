import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Integration, IntegrationStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { QUEUES } from '../../infra/queue/queue-names';
import { paginate } from '../../common/dto/pagination.dto';
import { InvalidStateDomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import {
  ConnectorConfig,
  NormalizedIntegrationEvent,
  WebhookHeaders,
} from './connectors/connector.interface';
import { ConnectorRegistry } from './connectors/connector.registry';
import { IntegrationEventsQueryDto } from './dto/integrations.dto';
import { IntegrationCredentialsService } from './integration-credentials.service';
import { WebhookSignatureInvalidError } from './integrations.errors';

export interface IntegrationJobData {
  eventId: string;
  integrationId: string;
  organizationId: string;
}

export interface StoredWebhookPayload {
  body: unknown;
  headers: Record<string, string>;
}

// Only descriptive headers are persisted. Signatures and anything that could carry a secret stay
// out of the database.
const STORED_HEADERS = [
  'content-type',
  'x-shopify-topic',
  'x-shopify-shop-domain',
  'x-shopify-webhook-id',
  'x-shopify-api-version',
  'x-wc-webhook-topic',
  'x-wc-webhook-resource',
  'x-wc-webhook-event',
  'x-wc-webhook-delivery-id',
  'x-razorpay-event-id',
  'x-webhook-id',
  'x-webhook-event',
  'idempotency-key',
];

@Injectable()
export class IntegrationEventsService {
  private readonly logger = new Logger(IntegrationEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ConnectorRegistry,
    private readonly credentials: IntegrationCredentialsService,
    @InjectQueue(QUEUES.INTEGRATION) private readonly queue: Queue<IntegrationJobData>,
  ) {}

  async list(organizationId: string, integrationId: string, query: IntegrationEventsQueryDto) {
    await this.requireIntegration(organizationId, integrationId);
    const where: Prisma.IntegrationEventWhereInput = { integrationId, status: query.status };
    const [items, total] = await Promise.all([
      this.prisma.integrationEvent.findMany({
        where,
        orderBy: { receivedAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.integrationEvent.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async retry(organizationId: string, integrationId: string, eventId: string) {
    await this.requireIntegration(organizationId, integrationId);
    const event = await this.prisma.integrationEvent.findFirst({
      where: { id: eventId, integrationId },
    });
    if (!event) {
      throw new NotFoundDomainError('Integration event', eventId);
    }
    if (event.status !== 'FAILED' && event.status !== 'SKIPPED') {
      throw new InvalidStateDomainError('Only failed or skipped events can be retried', {
        status: event.status,
      });
    }
    const updated = await this.prisma.integrationEvent.update({
      where: { id: event.id },
      data: { status: 'RECEIVED', error: null, processedAt: null },
    });
    await this.enqueue(
      { eventId: event.id, integrationId, organizationId },
      `integration-event:${event.id}:retry-${Date.now()}`,
    );
    return updated;
  }

  // Inbound webhook path. Verification happens against the stored secret, the payload is parsed
  // only to derive an id and type, and the heavy lifting is left to the worker.
  async receiveWebhook(
    providerSlug: string,
    integrationId: string,
    rawBody: Buffer,
    body: unknown,
    headers: WebhookHeaders,
  ): Promise<{ received: true; eventId?: string; duplicate?: boolean; ignored?: boolean }> {
    const provider = this.registry.resolveProvider(providerSlug);
    const integration = await this.prisma.integration.findFirst({
      where: { id: integrationId, provider, deletedAt: null },
    });
    if (!integration) {
      throw new NotFoundDomainError('Integration', integrationId);
    }
    const connector = this.registry.get(provider);
    const secret = this.credentials.decryptSecret(integration);
    const config = integration.config as ConnectorConfig;
    if (!secret || !connector.verifyWebhook(rawBody, headers, secret, config)) {
      throw new WebhookSignatureInvalidError();
    }
    if (integration.status === IntegrationStatus.DISCONNECTED) {
      return { received: true, ignored: true };
    }
    const normalized = this.safeParse(
      connector.parseWebhook.bind(connector),
      body,
      headers,
      config,
    );
    const eventType = normalized.events[0]?.eventType ?? normalized.rawType ?? 'unknown';
    const externalEventId = normalized.events[0]?.externalEventId ?? null;
    const payload: StoredWebhookPayload = { body, headers: this.pickHeaders(headers) };
    if (externalEventId) {
      const existing = await this.prisma.integrationEvent.findUnique({
        where: {
          integrationId_externalEventId: { integrationId: integration.id, externalEventId },
        },
        select: { id: true },
      });
      if (existing) {
        return { received: true, duplicate: true };
      }
    }
    try {
      const event = await this.prisma.integrationEvent.create({
        data: {
          integrationId: integration.id,
          externalEventId,
          eventType,
          payload: payload as unknown as Prisma.InputJsonObject,
          status: normalized.error
            ? 'FAILED'
            : normalized.events.length === 0
              ? 'SKIPPED'
              : 'RECEIVED',
          error:
            normalized.error ??
            (normalized.events.length === 0 ? 'No handler for this event type' : null),
          processedAt: normalized.error || normalized.events.length === 0 ? new Date() : null,
        },
      });
      if (event.status === 'RECEIVED') {
        await this.enqueue(
          {
            eventId: event.id,
            integrationId: integration.id,
            organizationId: integration.organizationId,
          },
          `integration-event:${event.id}:initial`,
        );
      }
      return { received: true, eventId: event.id };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { received: true, duplicate: true };
      }
      throw error;
    }
  }

  private safeParse(
    parse: (
      payload: unknown,
      headers: WebhookHeaders,
      config: ConnectorConfig,
    ) => NormalizedIntegrationEvent[],
    body: unknown,
    headers: WebhookHeaders,
    config: ConnectorConfig,
  ) {
    try {
      return {
        events: parse(body, headers, config),
        rawType: this.rawType(body, headers),
        error: undefined,
      };
    } catch (error) {
      this.logger.warn(`Webhook payload could not be parsed: ${(error as Error).message}`);
      return {
        events: [],
        rawType: this.rawType(body, headers),
        error: `Payload could not be parsed: ${(error as Error).message}`,
      };
    }
  }

  private rawType(body: unknown, headers: WebhookHeaders): string | undefined {
    const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const fromHeader =
      headers['x-shopify-topic'] ?? headers['x-wc-webhook-topic'] ?? headers['x-webhook-event'];
    const header = Array.isArray(fromHeader) ? fromHeader[0] : fromHeader;
    const fromBody = record.type ?? record.event ?? record.topic;
    return header ?? (typeof fromBody === 'string' ? fromBody : undefined);
  }

  private pickHeaders(headers: WebhookHeaders): Record<string, string> {
    const out: Record<string, string> = {};
    for (const name of STORED_HEADERS) {
      const value = headers[name];
      const single = Array.isArray(value) ? value[0] : value;
      if (single) {
        out[name] = single.slice(0, 255);
      }
    }
    return out;
  }

  private async enqueue(data: IntegrationJobData, jobId: string): Promise<void> {
    await this.queue.add('process', data, { jobId });
  }

  private async requireIntegration(
    organizationId: string,
    integrationId: string,
  ): Promise<Integration> {
    const integration = await this.prisma.integration.findFirst({
      where: { id: integrationId, organizationId, deletedAt: null },
    });
    if (!integration) {
      throw new NotFoundDomainError('Integration', integrationId);
    }
    return integration;
  }
}
