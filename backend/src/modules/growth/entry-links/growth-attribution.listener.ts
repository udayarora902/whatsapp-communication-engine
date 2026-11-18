import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { MessageDirection, OptInStatus, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { runWithTenant } from '../../../infra/tenancy/tenant-context';
import { ConsentService } from '../../contacts/consent.service';
import { TagsService } from '../../contacts/tags.service';
import { GrowthSupportService } from '../common/growth-support.service';
import { parseReferenceToken } from '../common/reference-token';
import { GROWTH_EVENTS, GROWTH_SOURCES } from '../growth.constants';

interface ReceivedPayload {
  messageId?: string;
  conversationId?: string;
  contactId?: string;
  text?: string | null;
}

interface AttributionTarget {
  organizationId: string;
  conversationId: string;
  contactId: string;
  messageId?: string;
  text: string | null;
}

// Organization settings JSON: { growth: { entryLinkImpliesOptIn?: boolean } }. Starting the chat
// is an affirmative customer action, so attribution implies opt in unless the tenant disables it.
export function entryLinkImpliesOptIn(settings: unknown): boolean {
  const growth = (settings as { growth?: { entryLinkImpliesOptIn?: unknown } } | null)?.growth;
  return growth?.entryLinkImpliesOptIn !== false;
}

@Injectable()
export class GrowthAttributionListener {
  private readonly logger = new Logger(GrowthAttributionListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly support: GrowthSupportService,
    private readonly tags: TagsService,
    private readonly consent: ConsentService,
    private readonly events: DomainEventPublisher,
  ) {}

  @OnEvent(EVENTS.MESSAGE_RECEIVED, { async: true, promisify: true })
  async handle(event: DomainEvent<ReceivedPayload>): Promise<void> {
    const { payload, organizationId } = event;
    const reference = parseReferenceToken(payload.text);
    if (!reference || !payload.conversationId || !payload.contactId) {
      return;
    }
    const target: AttributionTarget = {
      organizationId,
      conversationId: payload.conversationId,
      contactId: payload.contactId,
      messageId: payload.messageId,
      text: payload.text ?? null,
    };
    try {
      const claimed = await this.support.claimOnce(
        'attribution',
        payload.messageId ?? payload.conversationId,
      );
      if (!claimed || !(await this.isFirstInbound(target))) {
        return;
      }
      await runWithTenant(organizationId, () =>
        reference.kind === 'entry_link'
          ? this.attributeEntryLink(target, reference.slug)
          : this.attributeWidget(target, reference.publicKeyPrefix),
      );
    } catch (error) {
      this.logger.error(`Growth attribution failed: ${(error as Error).message}`);
    }
  }

  private async isFirstInbound(target: AttributionTarget): Promise<boolean> {
    const earlier = await this.prisma.message.count({
      where: {
        organizationId: target.organizationId,
        conversationId: target.conversationId,
        direction: MessageDirection.INBOUND,
        ...(target.messageId ? { id: { not: target.messageId } } : {}),
      },
    });
    return earlier === 0;
  }

  async attributeEntryLink(target: AttributionTarget, slug: string): Promise<void> {
    const { organizationId, conversationId, contactId } = target;
    const link = await this.prisma.whatsAppEntryLink.findFirst({
      where: { slug, organizationId },
      select: { id: true, tagNames: true },
    });
    if (!link) {
      return;
    }
    // The entryLinkId null condition makes the counter increment exactly once per conversation.
    const updated = await this.prisma.conversation.updateMany({
      where: { id: conversationId, organizationId, contactId, entryLinkId: null },
      data: { entryLinkId: link.id, version: { increment: 1 } },
    });
    if (updated.count === 0) {
      return;
    }
    await this.prisma.whatsAppEntryLink.updateMany({
      where: { id: link.id, organizationId },
      data: { conversationCount: { increment: 1 } },
    });
    await this.applyTags(organizationId, contactId, link.tagNames);
    await this.maybeOptIn(target, { entryLinkId: link.id });
    this.events.publish(GROWTH_EVENTS.ENTRY_LINK_CONVERSATION, organizationId, {
      entryLinkId: link.id,
      conversationId,
      contactId,
    });
  }

  async attributeWidget(target: AttributionTarget, keyPrefix: string): Promise<void> {
    const { organizationId, conversationId, contactId } = target;
    const widget = await this.prisma.chatWidget.findFirst({
      where: { organizationId, publicKey: { startsWith: keyPrefix } },
      select: { id: true, settings: true },
    });
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organizationId, contactId },
      select: { metadata: true, version: true },
    });
    if (!widget || !conversation) {
      return;
    }
    const metadata = (conversation.metadata ?? {}) as Record<string, unknown>;
    await this.prisma.conversation.updateMany({
      where: { id: conversationId, organizationId, version: conversation.version },
      data: {
        metadata: { ...metadata, growthWidgetId: widget.id } as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
    });
    const tagNames = (widget.settings as { tagNames?: unknown } | null)?.tagNames;
    await this.applyTags(organizationId, contactId, Array.isArray(tagNames) ? tagNames : []);
    this.events.publish(GROWTH_EVENTS.WIDGET_CONVERSATION, organizationId, {
      widgetId: widget.id,
      conversationId,
      contactId,
    });
  }

  private async applyTags(organizationId: string, contactId: string, tagNames: unknown[]) {
    for (const name of tagNames) {
      if (typeof name === 'string' && name.trim().length > 0) {
        await this.tags.addTagByName(organizationId, contactId, name);
      }
    }
  }

  private async maybeOptIn(target: AttributionTarget, evidence: Record<string, unknown>) {
    const [organization, contact] = await Promise.all([
      this.prisma.organization.findUnique({
        where: { id: target.organizationId },
        select: { settings: true },
      }),
      this.prisma.contact.findFirst({
        where: { id: target.contactId, organizationId: target.organizationId },
        select: { optInStatus: true },
      }),
    ]);
    // An explicit earlier opt out is never overridden implicitly, and an existing opt in needs no
    // second record.
    if (!contact || contact.optInStatus !== OptInStatus.UNKNOWN) {
      return;
    }
    if (!entryLinkImpliesOptIn(organization?.settings)) {
      return;
    }
    await this.consent.optIn(target.organizationId, target.contactId, {
      source: GROWTH_SOURCES.ENTRY_LINK,
      evidence: { ...evidence, messageId: target.messageId, at: new Date().toISOString() },
    });
  }
}
