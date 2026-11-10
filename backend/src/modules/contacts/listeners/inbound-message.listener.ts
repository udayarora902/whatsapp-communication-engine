import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { OptInStatus } from '@prisma/client';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ConsentService } from '../consent.service';
import { keywordSettingsFromOrganization, matchKeywordIntent } from '../opt-out-keywords';

// Messaging publishes this payload when an inbound message is stored. Only the fields used here
// are declared; the text may be under text or body depending on the producer.
export interface MessageReceivedPayload {
  contactId?: string;
  phoneE164?: string;
  messageId?: string;
  text?: string | null;
  body?: string | null;
  receivedAt?: string;
}

export const KEYWORD_CONSENT_SOURCE = 'whatsapp_keyword';

@Injectable()
export class InboundMessageListener {
  private readonly logger = new Logger(InboundMessageListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly consent: ConsentService,
  ) {}

  @OnEvent(EVENTS.MESSAGE_RECEIVED, { async: true, promisify: true })
  async handle(event: DomainEvent<MessageReceivedPayload>): Promise<void> {
    try {
      await this.process(event);
    } catch (error) {
      this.logger.error(
        `Failed to process inbound message for contacts: ${(error as Error).message}`,
      );
    }
  }

  async process(event: DomainEvent<MessageReceivedPayload>): Promise<void> {
    const { organizationId, payload } = event;
    const contact = await this.resolveContact(organizationId, payload);
    if (!contact) {
      return;
    }
    const seenAt = payload.receivedAt ? new Date(payload.receivedAt) : new Date(event.occurredAt);
    await this.prisma.contact.update({
      where: { id: contact.id },
      data: { lastSeenAt: seenAt, lastMessageAt: seenAt },
    });
    const text = payload.text ?? payload.body ?? null;
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    const intent = matchKeywordIntent(
      text,
      keywordSettingsFromOrganization(organization?.settings),
    );
    if (intent === 'opt_out' && contact.optInStatus !== OptInStatus.OPTED_OUT) {
      await this.consent.optOut(organizationId, contact.id, {
        source: KEYWORD_CONSENT_SOURCE,
        evidence: { messageId: payload.messageId, text },
      });
    } else if (intent === 'opt_in' && contact.optInStatus !== OptInStatus.OPTED_IN) {
      await this.consent.optIn(organizationId, contact.id, {
        source: KEYWORD_CONSENT_SOURCE,
        evidence: { messageId: payload.messageId, text },
      });
    }
  }

  private resolveContact(organizationId: string, payload: MessageReceivedPayload) {
    if (payload.contactId) {
      return this.prisma.contact.findFirst({
        where: { id: payload.contactId, organizationId },
        select: { id: true, optInStatus: true },
      });
    }
    if (payload.phoneE164) {
      return this.prisma.contact.findFirst({
        where: { organizationId, phoneE164: payload.phoneE164 },
        select: { id: true, optInStatus: true },
      });
    }
    return null;
  }
}
