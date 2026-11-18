import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  ActorType,
  Message,
  MessageDirection,
  MessageStatus,
  Prisma,
  UsageMeter,
} from '@prisma/client';
import { Queue } from 'bullmq';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { normalizePhone } from '../../common/utils/phone';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { QUEUES } from '../../infra/queue/queue-names';
import { UsageService } from '../billing/usage.service';
import { ChannelWithAccount } from '../channels/channel-credentials.service';
import { NormalizedInboundMessage } from '../channels/providers/provider.interface';
import { ContactsService } from '../contacts/contacts.service';
import { FlowResponseRecorder } from '../whatsapp-flows/core/flow-response.recorder';
import { AdReferralService } from './ad-referral.service';
import { ConversationsCoreService } from './conversations-core.service';
import { extractInboundReply, isCsatReply } from './inbound-reply';
import {
  MEDIA_DOWNLOAD_JOB_OPTIONS,
  MediaDownloadJobData,
  mediaDownloadJobId,
} from './media-download.handler';

@Injectable()
export class InboundMessageHandler {
  private readonly logger = new Logger(InboundMessageHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contacts: ContactsService,
    private readonly conversations: ConversationsCoreService,
    private readonly usage: UsageService,
    private readonly events: DomainEventPublisher,
    private readonly referrals: AdReferralService,
    private readonly flowResponses: FlowResponseRecorder,
    @InjectQueue(QUEUES.MEDIA_DOWNLOAD) private readonly mediaQueue: Queue<MediaDownloadJobData>,
  ) {}

  async handle(
    channel: ChannelWithAccount,
    inbound: NormalizedInboundMessage,
  ): Promise<Message | null> {
    const organizationId = channel.organizationId;
    const phone = normalizePhone(`+${inbound.from}`);
    const contact = await this.contacts.findOrCreateByPhone(organizationId, phone, {
      waId: inbound.from,
      fullName: inbound.profileName,
      source: 'whatsapp_inbound',
      bypassPlanLimit: true,
    });
    const reply = extractInboundReply(inbound.interactive);
    const preserveStatus = isCsatReply(reply);
    const conversation = await this.conversations.resolveForInbound(
      organizationId,
      channel.id,
      contact.id,
      { preserveStatus },
    );
    let message: Message;
    try {
      message = await this.prisma.message.create({
        data: {
          organizationId,
          channelId: channel.id,
          conversationId: conversation.id,
          contactId: contact.id,
          provider: channel.provider,
          providerMessageId: inbound.providerMessageId,
          direction: MessageDirection.INBOUND,
          type: inbound.type,
          status: MessageStatus.RECEIVED,
          body: inbound.text ?? null,
          payload: this.payloadFor(inbound) as Prisma.InputJsonValue,
          mediaMimeType: inbound.media?.mimeType,
          senderType: ActorType.USER,
          sentAt: inbound.timestamp,
          deliveredAt: new Date(),
          providerResponse: inbound.raw as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        this.logger.debug(
          { providerMessageId: inbound.providerMessageId },
          'Duplicate inbound message ignored',
        );
        return null;
      }
      throw error;
    }
    if (inbound.media) {
      // The row is committed first so the message is visible immediately; the binary follows from
      // the MEDIA_DOWNLOAD queue with its own retries.
      await this.mediaQueue.add(
        'download',
        { messageId: message.id, organizationId },
        { ...MEDIA_DOWNLOAD_JOB_OPTIONS, jobId: mediaDownloadJobId(message.id) },
      );
    }
    await this.prisma.contact.update({
      where: { id: contact.id },
      data: {
        lastSeenAt: inbound.timestamp,
        lastMessageAt: inbound.timestamp,
        waId: contact.waId ?? inbound.from,
      },
    });
    await this.conversations.touchForMessage(conversation.id, {
      id: message.id,
      direction: MessageDirection.INBOUND,
      createdAt: message.createdAt,
      senderType: ActorType.USER,
      preserveStatus,
    });
    if (inbound.referral) {
      await this.referrals.attach({
        organizationId,
        conversationId: conversation.id,
        contactId: contact.id,
        messageId: message.id,
        receivedAt: inbound.timestamp,
        referral: inbound.referral,
      });
    }
    if (inbound.flowReply) {
      await this.flowResponses.record({
        organizationId,
        channelId: channel.id,
        conversationId: conversation.id,
        contactId: contact.id,
        messageId: message.id,
        contextProviderMessageId: inbound.contextProviderMessageId,
        reply: inbound.flowReply,
      });
    }
    const repliedTo = inbound.contextProviderMessageId
      ? await this.prisma.message.findFirst({
          where: {
            organizationId,
            channelId: channel.id,
            providerMessageId: inbound.contextProviderMessageId,
          },
          select: { id: true, campaignId: true },
        })
      : null;
    this.events.publish(EVENTS.MESSAGE_RECEIVED, organizationId, {
      messageId: message.id,
      conversationId: conversation.id,
      contactId: contact.id,
      channelId: channel.id,
      type: message.type,
      text: message.body,
      reply,
      contextMessageId: repliedTo?.id ?? null,
      contextCampaignId: repliedTo?.campaignId ?? null,
      // Additive: present only on messages that carry a Click to WhatsApp referral.
      ...(inbound.referral ? { referral: inbound.referral } : {}),
    });
    await this.usage.record({
      organizationId,
      meter: UsageMeter.MESSAGES_RECEIVED,
      quantity: 1,
      referenceType: 'message',
      referenceId: message.id,
      idempotencyKey: `${message.id}:received`,
    });
    return message;
  }

  private payloadFor(inbound: NormalizedInboundMessage): Record<string, unknown> {
    return {
      profileName: inbound.profileName,
      media: inbound.media,
      mediaStatus: inbound.media ? 'pending' : undefined,
      location: inbound.location,
      interactive: inbound.interactive,
      contextProviderMessageId: inbound.contextProviderMessageId,
      referral: inbound.referral,
      flowToken: inbound.flowReply?.flowToken,
    };
  }
}
