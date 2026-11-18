import { Injectable } from '@nestjs/common';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import {
  attributionWindow,
  pickLastClick,
  readAttributionSettings,
  toMinorUnits,
} from '../attribution';
import { LINK_EVENTS, LinkConversionPayload } from '../links.constants';

export interface OrderForAttribution {
  contactId: string;
  orderId: string;
  amount: unknown;
  currency?: string | null;
  orderAt: Date;
}

const CANDIDATE_LIMIT = 20;

@Injectable()
export class LinkAttributionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
  ) {}

  // Returns the campaign credited with the order, or null when no tracked click qualifies.
  async attributeOrder(organizationId: string, order: OrderForAttribution): Promise<string | null> {
    const revenueMinor = toMinorUnits(order.amount);
    if (revenueMinor === null) {
      return null;
    }
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId },
      select: { settings: true },
    });
    if (!org) {
      return null;
    }
    const settings = readAttributionSettings(org.settings);
    const window = attributionWindow(order.orderAt, settings.clickWindowDays);
    const candidates = await this.prisma.linkClick.findMany({
      where: {
        organizationId,
        contactId: order.contactId,
        isBot: false,
        campaignId: { not: null },
        clickedAt: { gte: window.from, lte: window.to },
      },
      orderBy: { clickedAt: 'desc' },
      take: CANDIDATE_LIMIT,
      select: { campaignId: true, clickedAt: true, isBot: true },
    });
    const click = pickLastClick(candidates, order.orderAt, settings.clickWindowDays);
    if (!click?.campaignId) {
      return null;
    }
    // One conversion per recipient: the first attributed order wins and later orders never
    // overwrite its revenue.
    const updated = await this.prisma.campaignRecipient.updateMany({
      where: {
        campaignId: click.campaignId,
        contactId: order.contactId,
        convertedAt: null,
        campaign: { organizationId },
      },
      data: { convertedAt: order.orderAt, revenueMinor },
    });
    if (updated.count === 0) {
      return null;
    }
    const currency = order.currency ? order.currency.toUpperCase() : null;
    this.events.publish<LinkConversionPayload>(LINK_EVENTS.CONVERSION, organizationId, {
      campaignId: click.campaignId,
      contactId: order.contactId,
      orderId: order.orderId,
      revenueMinor,
      currency,
    });
    return click.campaignId;
  }
}
