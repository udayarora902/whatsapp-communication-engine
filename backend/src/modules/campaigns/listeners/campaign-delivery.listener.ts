import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { CampaignStatsService } from '../campaign-stats.service';

// Payload fields the messaging domain publishes with its events. Only the subset used here is typed.
interface MessageEventPayload {
  messageId?: string;
  contactId?: string;
  campaignId?: string | null;
  status?: string;
  errorCode?: string;
  errorMessage?: string;
  occurredAt?: string;
}

type RecipientStatus = 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';

const STATUS_MAP: Record<string, RecipientStatus> = {
  SENT: 'SENT',
  ACCEPTED: 'SENT',
  DELIVERED: 'DELIVERED',
  READ: 'READ',
  FAILED: 'FAILED',
};

// Keeps campaign_recipients in sync with provider delivery events and attributes inbound replies.
@Injectable()
export class CampaignDeliveryListener {
  private readonly logger = new Logger(CampaignDeliveryListener.name);

  constructor(private readonly stats: CampaignStatsService) {}

  @OnEvent(EVENTS.MESSAGE_SENT, { async: true, promisify: true })
  async onSent(event: DomainEvent<MessageEventPayload>): Promise<void> {
    await this.apply(event, 'SENT');
  }

  @OnEvent(EVENTS.MESSAGE_STATUS_UPDATED, { async: true, promisify: true })
  async onStatusUpdated(event: DomainEvent<MessageEventPayload>): Promise<void> {
    const mapped = STATUS_MAP[(event.payload.status ?? '').toUpperCase()];
    if (mapped) {
      await this.apply(event, mapped);
    }
  }

  @OnEvent(EVENTS.MESSAGE_FAILED, { async: true, promisify: true })
  async onFailed(event: DomainEvent<MessageEventPayload>): Promise<void> {
    await this.apply(event, 'FAILED');
  }

  @OnEvent(EVENTS.MESSAGE_RECEIVED, { async: true, promisify: true })
  async onReceived(event: DomainEvent<MessageEventPayload>): Promise<void> {
    if (!event.payload.contactId) {
      return;
    }
    try {
      await this.stats.markReplied(
        event.organizationId,
        event.payload.contactId,
        occurredAt(event),
      );
    } catch (error) {
      this.logger.error(`Reply attribution failed: ${(error as Error).message}`);
    }
  }

  private async apply(
    event: DomainEvent<MessageEventPayload>,
    status: RecipientStatus,
  ): Promise<void> {
    const { messageId, campaignId } = event.payload;
    // Events that explicitly carry a null campaignId are not campaign messages and are skipped early.
    if (!messageId || campaignId === null) {
      return;
    }
    try {
      await this.stats.applyMessageStatus(
        event.organizationId,
        messageId,
        status,
        occurredAt(event),
        { code: event.payload.errorCode, message: event.payload.errorMessage },
        campaignId ?? undefined,
      );
    } catch (error) {
      this.logger.error(
        `Recipient status update failed for message ${messageId}: ${(error as Error).message}`,
      );
    }
  }
}

function occurredAt(event: DomainEvent<MessageEventPayload>): Date {
  const raw = event.payload.occurredAt ?? event.occurredAt;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}
