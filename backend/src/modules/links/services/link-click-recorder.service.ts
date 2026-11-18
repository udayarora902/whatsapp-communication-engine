import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { isBotUserAgent } from '../click-utils';
import { LINK_EVENTS, LinkClickedPayload, LinkClickJobData } from '../links.constants';

export type ClickOutcome = 'recorded' | 'bot' | 'duplicate' | 'unknown_link';

@Injectable()
export class LinkClickRecorderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
  ) {}

  async record(data: LinkClickJobData): Promise<ClickOutcome> {
    const link = await this.prisma.trackedLink.findUnique({
      where: { code: data.code },
      select: {
        id: true,
        organizationId: true,
        campaignId: true,
        contactId: true,
        variantKey: true,
        messageId: true,
      },
    });
    if (!link) {
      return 'unknown_link';
    }
    const isBot = isBotUserAgent(data.userAgent);
    const clickedAt = new Date(data.clickedAt);
    const organizationId = link.organizationId;
    const result = await this.prisma.runInTransaction(async (tx) => {
      const inserted = await tx.$executeRaw(Prisma.sql`
        INSERT INTO link_clicks
          (id, "organizationId", "linkId", "contactId", "campaignId", "ipHash", "userAgent", referer, "isBot", "clickedAt")
        VALUES (${data.clickId}::uuid, ${organizationId}::uuid, ${link.id}::uuid, ${link.contactId}::uuid,
          ${link.campaignId}::uuid, ${data.ipHash}, ${data.userAgent}, ${data.referer}, ${isBot}, ${clickedAt})
        ON CONFLICT (id) DO NOTHING`);
      if (inserted === 0) {
        return { duplicate: true, firstClick: false };
      }
      if (isBot) {
        return { duplicate: false, firstClick: false };
      }
      await tx.$executeRaw(Prisma.sql`
        UPDATE tracked_links SET
          "clickCount" = "clickCount" + 1,
          "firstClickedAt" = LEAST(COALESCE("firstClickedAt", ${clickedAt}), ${clickedAt}),
          "lastClickedAt" = GREATEST(COALESCE("lastClickedAt", ${clickedAt}), ${clickedAt})
        WHERE id = ${link.id}::uuid AND "organizationId" = ${organizationId}::uuid`);
      if (!link.campaignId || !link.contactId) {
        return { duplicate: false, firstClick: false };
      }
      // Only a null clickedAt is set, so the first click time is never moved.
      const updated = await tx.campaignRecipient.updateMany({
        where: {
          campaignId: link.campaignId,
          contactId: link.contactId,
          clickedAt: null,
          campaign: { organizationId },
        },
        data: { clickedAt },
      });
      return { duplicate: false, firstClick: updated.count > 0 };
    });
    if (result.duplicate) {
      return 'duplicate';
    }
    if (isBot) {
      return 'bot';
    }
    if (link.campaignId && link.contactId) {
      this.events.publish<LinkClickedPayload>(LINK_EVENTS.CLICKED, organizationId, {
        linkId: link.id,
        campaignId: link.campaignId,
        contactId: link.contactId,
        variantKey: link.variantKey,
        messageId: link.messageId,
        firstClick: result.firstClick,
      });
    }
    return 'recorded';
  }
}
