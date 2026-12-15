import { Injectable, Logger } from '@nestjs/common';
import {
  ChannelStatus,
  Message,
  MessageStatus,
  MessageType,
  Prisma,
  ProviderKind,
  UsageMeter,
} from '@prisma/client';
import { DelayedError, Job, UnrecoverableError } from 'bullmq';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { UsageService } from '../billing/usage.service';
import { asRecord } from '../channels/channel-credentials.service';
import { ChannelsService } from '../channels/channels.service';
import {
  isCredentialError,
  ProviderError,
  toProviderError,
} from '../channels/providers/provider.errors';
import { ProviderRegistry } from '../channels/providers/provider.registry';
import {
  ChannelRateLimiterService,
  DEFAULT_THROTTLE_PER_SECOND,
} from './channel-rate-limiter.service';
import { ConversationsCoreService } from './conversations-core.service';
import { MockStatusSimulator } from './mock-status-simulator.service';
import { MessageSendJobData } from './messaging.service';
import { OutboundPayloadBuilder } from './outbound-payload.builder';

// Minimal view of a BullMQ job so the handler can be driven from tests without a Worker.
export type SendJob = Pick<Job<MessageSendJobData>, 'data'> &
  Partial<Pick<Job<MessageSendJobData>, 'attemptsMade' | 'opts' | 'moveToDelayed' | 'id'>>;

@Injectable()
export class OutboundSendHandler {
  private readonly logger = new Logger(OutboundSendHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly registry: ProviderRegistry,
    private readonly limiter: ChannelRateLimiterService,
    private readonly payloads: OutboundPayloadBuilder,
    private readonly conversations: ConversationsCoreService,
    private readonly usage: UsageService,
    private readonly events: DomainEventPublisher,
    private readonly mockStatus: MockStatusSimulator,
  ) {}

  async handle(job: SendJob, token?: string): Promise<void> {
    const message = await this.prisma.message.findUnique({
      where: { id: job.data.messageId },
      include: { contact: { select: { phoneE164: true } } },
    });
    if (!message || message.organizationId !== job.data.organizationId) {
      this.logger.warn({ messageId: job.data.messageId }, 'Send job for unknown message, skipping');
      return;
    }
    if (message.status !== MessageStatus.QUEUED && message.status !== MessageStatus.SENDING) {
      return;
    }
    const loaded = await this.channels.loadWithContext(message.channelId);
    if (!loaded || loaded.channel.organizationId !== message.organizationId) {
      await this.fail(
        message,
        new ProviderError('Channel no longer exists', {
          code: 'CHANNEL_NOT_FOUND',
          kind: 'TERMINAL',
        }),
      );
      throw new UnrecoverableError('CHANNEL_NOT_FOUND');
    }
    const { channel, ctx } = loaded;
    if (channel.status !== ChannelStatus.CONNECTED) {
      await this.fail(
        message,
        new ProviderError(`Channel is ${channel.status}`, {
          code: 'CHANNEL_NOT_CONNECTED',
          kind: 'TERMINAL',
        }),
      );
      throw new UnrecoverableError('CHANNEL_NOT_CONNECTED');
    }

    const rate =
      Number(asRecord(channel.settings).throttlePerSecond) || DEFAULT_THROTTLE_PER_SECOND;
    const decision = await this.limiter.tryAcquire(channel.id, rate);
    if (!decision.allowed) {
      if (token && job.moveToDelayed) {
        await job.moveToDelayed(Date.now() + decision.retryAfterMs, token);
        throw new DelayedError();
      }
      throw new ProviderError('Channel rate limit reached', {
        code: 'CHANNEL_THROTTLED',
        kind: 'RETRYABLE',
      });
    }

    await this.prisma.message.update({
      where: { id: message.id },
      data: { status: MessageStatus.SENDING, attemptCount: { increment: 1 } },
    });
    try {
      const payload = await this.payloads.build(message, message.contact.phoneE164);
      const result = await this.registry.resolve(channel.provider).sendMessage(ctx, payload);
      await this.succeed(message, result.providerMessageId, result.raw);
      if (channel.provider === ProviderKind.MOCK) {
        await this.mockStatus.schedule(channel, result.providerMessageId);
      }
    } catch (error) {
      const failure = toProviderError(error);
      const attempts = (job.opts?.attempts ?? 1) as number;
      const exhausted = (job.attemptsMade ?? 0) + 1 >= attempts;
      if (failure.isRetryable && !exhausted) {
        await this.prisma.message.update({
          where: { id: message.id },
          data: { errorCode: failure.code, errorMessage: failure.message.slice(0, 500) },
        });
        this.logger.warn({ messageId: message.id, code: failure.code }, 'Send failed, will retry');
        throw failure;
      }
      await this.fail(message, failure);
      if (isCredentialError(failure)) {
        await this.channels.setStatus(channel, ChannelStatus.ERROR, { reason: failure.code });
      }
      throw new UnrecoverableError(failure.code);
    }
  }

  private async succeed(message: Message, providerMessageId: string, raw: unknown): Promise<void> {
    const sentAt = new Date();
    try {
      await this.prisma.message.update({
        where: { id: message.id },
        data: {
          status: MessageStatus.ACCEPTED,
          providerMessageId,
          sentAt,
          errorCode: null,
          errorMessage: null,
          providerResponse: (raw ?? null) as Prisma.InputJsonValue,
          events: {
            create: {
              status: MessageStatus.ACCEPTED,
              providerEventId: providerMessageId,
              occurredAt: sentAt,
            },
          },
        },
      });
    } catch (error) {
      // The provider accepted the message but we lost the race recording it. Never resend.
      this.logger.error(
        { messageId: message.id, err: (error as Error).message },
        'Failed to record accepted send',
      );
      return;
    }
    await this.conversations.touchForMessage(message.conversationId, {
      id: message.id,
      direction: message.direction,
      createdAt: sentAt,
      senderType: message.senderType,
    });
    this.events.publish(EVENTS.MESSAGE_SENT, message.organizationId, {
      messageId: message.id,
      conversationId: message.conversationId,
      contactId: message.contactId,
      channelId: message.channelId,
      campaignId: message.campaignId,
      type: message.type,
      providerMessageId,
    });
    await this.usage.record({
      organizationId: message.organizationId,
      meter: UsageMeter.MESSAGES_SENT,
      quantity: 1,
      referenceType: 'message',
      referenceId: message.id,
      idempotencyKey: `${message.id}:sent`,
    });
    if (message.type === MessageType.TEMPLATE) {
      await this.usage.record({
        organizationId: message.organizationId,
        meter: UsageMeter.TEMPLATE_MESSAGES,
        quantity: 1,
        referenceType: 'message',
        referenceId: message.id,
        idempotencyKey: `${message.id}:template`,
      });
    }
  }

  private async fail(message: Message, failure: ProviderError): Promise<void> {
    const failedAt = new Date();
    await this.prisma.message.update({
      where: { id: message.id },
      data: {
        status: MessageStatus.FAILED,
        failedAt,
        errorCode: failure.code,
        errorMessage: failure.message.slice(0, 500),
        providerResponse: {
          code: failure.code,
          providerCode: failure.providerCode ?? null,
          httpStatus: failure.httpStatus ?? null,
        } as Prisma.InputJsonValue,
        events: {
          create: {
            status: MessageStatus.FAILED,
            occurredAt: failedAt,
            payload: {
              code: failure.code,
              providerCode: failure.providerCode ?? null,
            } as Prisma.InputJsonValue,
          },
        },
      },
    });
    this.events.publish(EVENTS.MESSAGE_FAILED, message.organizationId, {
      messageId: message.id,
      conversationId: message.conversationId,
      contactId: message.contactId,
      channelId: message.channelId,
      campaignId: message.campaignId,
      errorCode: failure.code,
      errorMessage: failure.message,
    });
  }
}
