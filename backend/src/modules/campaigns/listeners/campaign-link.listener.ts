import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvent } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { CampaignStatsDebouncer } from '../campaign-stats-debouncer';

export const LINK_CLICKED_EVENT = 'link.clicked';
export const LINK_CONVERSION_EVENT = 'link.conversion';

// Fields read from the links domain events. Everything is optional because links outside
// campaigns (automation, AI replies) publish the same events.
interface LinkEventPayload {
  campaignId?: string | null;
  contactId?: string | null;
  isBot?: boolean;
  occurredAt?: string;
  clickedAt?: string;
  revenueMinor?: number;
  amountMinor?: number;
}

// Stamps the first click and the first conversion on the campaign recipient, then asks for a
// debounced stats recompute. Both writes only fill empty columns, so replayed events are no-ops.
@Injectable()
export class CampaignLinkListener {
  private readonly logger = new Logger(CampaignLinkListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly debouncer: CampaignStatsDebouncer,
  ) {}

  @OnEvent(LINK_CLICKED_EVENT, { async: true, promisify: true })
  async onClicked(event: DomainEvent<LinkEventPayload>): Promise<void> {
    const { campaignId, contactId, isBot } = event.payload;
    if (!campaignId || isBot) {
      return;
    }
    await this.safely(event, async () => {
      if (contactId) {
        await this.prisma.campaignRecipient.updateMany({
          where: {
            campaignId,
            contactId,
            clickedAt: null,
            campaign: { organizationId: event.organizationId },
          },
          data: { clickedAt: eventTime(event, event.payload.clickedAt) },
        });
      }
      await this.debouncer.schedule(event.organizationId, campaignId);
    });
  }

  @OnEvent(LINK_CONVERSION_EVENT, { async: true, promisify: true })
  async onConversion(event: DomainEvent<LinkEventPayload>): Promise<void> {
    const { campaignId, contactId } = event.payload;
    if (!campaignId) {
      return;
    }
    const revenue = Number(event.payload.revenueMinor ?? event.payload.amountMinor ?? 0);
    await this.safely(event, async () => {
      if (contactId) {
        await this.prisma.campaignRecipient.updateMany({
          where: {
            campaignId,
            contactId,
            convertedAt: null,
            campaign: { organizationId: event.organizationId },
          },
          data: {
            convertedAt: eventTime(event),
            revenueMinor: Number.isFinite(revenue) ? Math.max(0, Math.round(revenue)) : 0,
          },
        });
      }
      await this.debouncer.schedule(event.organizationId, campaignId);
    });
  }

  private async safely(event: DomainEvent<LinkEventPayload>, fn: () => Promise<void>) {
    try {
      await fn();
    } catch (error) {
      this.logger.error(
        `Campaign link event ${event.name} failed for campaign ${event.payload.campaignId}: ${(error as Error).message}`,
      );
    }
  }
}

function eventTime(event: DomainEvent<LinkEventPayload>, preferred?: string): Date {
  const parsed = new Date(preferred ?? event.payload.occurredAt ?? event.occurredAt);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}
