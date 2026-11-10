import { Injectable, Logger } from '@nestjs/common';
import { MessageStatus, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { classifyMetaError } from '../channels/providers/provider.errors';
import { NormalizedStatusUpdate } from '../channels/providers/provider.interface';
import { nextMessageStatus, timestampsFor } from './message-status';

@Injectable()
export class StatusUpdateHandler {
  private readonly logger = new Logger(StatusUpdateHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
  ) {}

  async handle(channelId: string, update: NormalizedStatusUpdate): Promise<void> {
    const message = await this.prisma.message.findUnique({
      where: {
        channelId_providerMessageId: { channelId, providerMessageId: update.providerMessageId },
      },
    });
    if (!message) {
      this.logger.debug(
        { channelId, providerMessageId: update.providerMessageId },
        'Status for unknown message',
      );
      return;
    }
    await this.appendEvent(message.id, update);
    const next = nextMessageStatus(message.status, update.status);
    if (!next) {
      return;
    }
    const failed = next === MessageStatus.FAILED;
    const mappedCode =
      failed && update.errorCode ? classifyMetaError(Number(update.errorCode)).code : undefined;
    const stamps = timestampsFor(next, update.timestamp);
    // Conditional update on the previous status so concurrent callbacks cannot regress the row.
    const result = await this.prisma.message.updateMany({
      where: { id: message.id, status: message.status },
      data: {
        status: next,
        sentAt: message.sentAt ?? stamps.sentAt,
        deliveredAt: message.deliveredAt ?? stamps.deliveredAt,
        readAt: message.readAt ?? stamps.readAt,
        failedAt: stamps.failedAt,
        errorCode: failed ? (mappedCode ?? 'PROVIDER_FAILED') : undefined,
        errorMessage: failed ? (update.errorMessage ?? 'Delivery failed').slice(0, 500) : undefined,
      },
    });
    if (result.count === 0) {
      return;
    }
    const payload = {
      messageId: message.id,
      conversationId: message.conversationId,
      contactId: message.contactId,
      channelId: message.channelId,
      campaignId: message.campaignId,
      status: next,
      previous: message.status,
      occurredAt: update.timestamp.toISOString(),
    };
    if (failed) {
      this.events.publish(EVENTS.MESSAGE_FAILED, message.organizationId, {
        ...payload,
        errorCode: mappedCode ?? 'PROVIDER_FAILED',
        providerErrorCode: update.errorCode ?? null,
        errorMessage: update.errorMessage ?? null,
      });
    } else {
      this.events.publish(EVENTS.MESSAGE_STATUS_UPDATED, message.organizationId, payload);
    }
  }

  private async appendEvent(messageId: string, update: NormalizedStatusUpdate): Promise<void> {
    try {
      await this.prisma.messageEvent.create({
        data: {
          messageId,
          status: update.status,
          providerEventId: update.providerMessageId,
          occurredAt: update.timestamp,
          payload: {
            errorCode: update.errorCode ?? null,
            recipient: update.recipient ?? null,
          } as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
  }
}
